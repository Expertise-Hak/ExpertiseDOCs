import logging
import os
import re
from hmac import compare_digest
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Path, Request, UploadFile
from fastapi.responses import StreamingResponse
from fastapi.routing import APIRoute
from fastapi.security import APIKeyHeader
from pydantic import UUID4, BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.formparsers import MultiPartException

from app.database import get_db
from app.file_storage import FileStorage, get_file_storage, iter_body


logger = logging.getLogger(__name__)
MAX_FILE_SIZE = 30 * 1024 * 1024
MAX_REQUEST_SIZE = 31 * 1024 * 1024
MIME_TYPE = re.compile(r"[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+", re.IGNORECASE | re.ASCII)


class FileMetadata(BaseModel):
    id: UUID4 = Field(description="UUID файла для скачивания, замены и удаления.")
    filename: str = Field(description="Имя файла, переданное в multipart-поле file.")
    content_type: str = Field(description="MIME-тип файла, например application/pdf.")
    size_bytes: int = Field(description="Размер содержимого файла в байтах.", ge=1, le=MAX_FILE_SIZE)


class DeletedFile(BaseModel):
    id: UUID4 = Field(description="UUID файла, который больше недоступен по этому API.")


class ErrorResponse(BaseModel):
    detail: str = Field(description="Текст причины ошибки.")


api_key_header = APIKeyHeader(
    name="X-Files-API-Key",
    description="Сервисный ключ доступа к файловому API.",
    auto_error=False,
)


def require_file_api_key(key: str | None):
    expected = os.getenv("FILES_API_KEY")
    if not expected:
        raise HTTPException(503, "Доступ к файловому API не настроен")
    if key is None or not compare_digest(key.encode(), expected.encode()):
        raise HTTPException(401, "Требуется действительный ключ X-Files-API-Key")


class FileRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handle_file_request(request: Request):
            require_file_api_key(await api_key_header(request))
            if request.method not in {"POST", "PUT"}:
                return await handle(request)

            too_large = "Размер multipart-запроса превышает 31 МиБ"
            length = request.headers.get("content-length", "0")
            try:
                content_length = int(length)
            except ValueError as exc:
                raise HTTPException(400, "Недопустимый Content-Length") from exc
            if content_length > MAX_REQUEST_SIZE:
                raise HTTPException(413, too_large)

            received = 0

            async def receive():
                nonlocal received
                message = await request.receive()
                received += len(message.get("body", b""))
                if received > MAX_REQUEST_SIZE:
                    # The multipart parser closes its temporary files on this exception.
                    raise MultiPartException(too_large)
                return message

            try:
                return await handle(Request(request.scope, receive))
            except StarletteHTTPException as exc:
                if received > MAX_REQUEST_SIZE:
                    raise HTTPException(413, too_large) from exc
                raise

        return handle_file_request


def error(description: str):
    return {"model": ErrorResponse, "description": description}


router = APIRouter(
    prefix="/files",
    tags=["Файлы"],
    route_class=FileRoute,
    dependencies=[Depends(api_key_header)],
    responses={
        401: error("Отсутствует или неверен сервисный ключ."),
        422: error("Ошибка валидации пути или данных запроса."),
        502: error("Ошибка обращения к Timeweb S3."),
        503: error("Файловый API не настроен или база блокировок недоступна."),
    },
)
upload_errors = {
    400: error("Некорректный multipart-запрос."),
    413: error("Размер файла превышает 30 МиБ или размер multipart-запроса превышает 31 МиБ."),
}
not_found = {404: error("Файл с указанным UUID отсутствует.")}

IncomingFile = Annotated[
    UploadFile,
    File(description="Файл от 1 байта до 30 МиБ. Передайте имя в filename и MIME-тип в Content-Type части."),
]
FileId = Annotated[UUID4, Path(description="UUID, полученный при загрузке файла.")]
Storage = Annotated[FileStorage, Depends(get_file_storage)]
Database = Annotated[Session, Depends(get_db)]


def file_metadata(file_id: UUID, file: UploadFile) -> FileMetadata:
    if not file.size:
        raise HTTPException(422, "Файл пуст")
    if file.size > MAX_FILE_SIZE:
        raise HTTPException(413, "Размер файла превышает 30 МиБ")
    filename = file.filename or ""
    if (
        not filename.strip() or filename.strip() in {".", ".."}
        or len(filename.encode()) > 255 or any(char in filename for char in "/\\")
        or any(ord(char) < 32 or ord(char) == 127 for char in filename)
    ):
        raise HTTPException(422, "Требуется имя файла без пути и управляющих символов, до 255 байт")
    content_type = file.content_type or "application/octet-stream"
    if (
        len(content_type) > 255
        or not MIME_TYPE.fullmatch(content_type.partition(";")[0].strip())
        or not all(32 <= ord(char) < 127 for char in content_type)
    ):
        raise HTTPException(422, "Требуется корректный MIME-тип файла")
    return FileMetadata(id=file_id, filename=filename, content_type=content_type, size_bytes=file.size)


def save_file(storage: FileStorage, file: UploadFile, metadata: FileMetadata):
    storage.put(metadata.id, file.file, metadata.filename, metadata.content_type, metadata.size_bytes)


def lock_file(db: Session, file_id: UUID):
    # The transaction ends when get_db closes the session, after the S3 operation.
    lock_id = int.from_bytes(file_id.bytes[:8], byteorder="big", signed=True)
    try:
        db.execute(text("SELECT pg_advisory_xact_lock(:lock_id)"), {"lock_id": lock_id})
    except SQLAlchemyError as exc:
        logger.warning("Could not lock file %s (%s)", file_id, type(exc).__name__)
        raise HTTPException(503, "Не удалось заблокировать файл для изменения") from exc


@router.post(
    "",
    status_code=201,
    summary="Загрузить файл",
    response_model=FileMetadata,
    responses=upload_errors,
)
def upload_file(file: IncomingFile, storage: Storage):
    metadata = file_metadata(uuid4(), file)
    save_file(storage, file, metadata)
    return metadata


@router.get(
    "/{file_id}",
    summary="Скачать файл",
    description="Возвращает содержимое файла с его MIME-типом и именем в Content-Disposition.",
    response_class=StreamingResponse,
    responses={
        200: {
            "description": "Двоичное содержимое файла. Фактический MIME-тип указан в Content-Type.",
            "content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}},
            "headers": {
                "Content-Disposition": {
                    "description": "Имя файла в параметре filename*, закодированное в UTF-8.",
                    "schema": {"type": "string"},
                },
                "Content-Length": {
                    "description": "Размер файла в байтах.",
                    "schema": {"type": "integer"},
                },
            },
        },
        **not_found,
    },
)
def download_file(file_id: FileId, storage: Storage):
    obj = storage.get(file_id)
    filename = obj.get("Metadata", {}).get("filename", str(file_id))
    return StreamingResponse(
        iter_body(obj["Body"]),
        headers={
            "Content-Type": obj.get("ContentType") or "application/octet-stream",
            "Content-Disposition": f"attachment; filename*=UTF-8''{filename}",
            "Content-Length": str(obj["ContentLength"]),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.put(
    "/{file_id}",
    summary="Заменить файл",
    description="Заменяет содержимое, имя и MIME-тип существующего файла. UUID сохраняется.",
    response_model=FileMetadata,
    responses={**upload_errors, **not_found},
)
def replace_file(file_id: FileId, file: IncomingFile, storage: Storage, db: Database):
    metadata = file_metadata(file_id, file)
    lock_file(db, file_id)
    storage.require_exists(file_id)
    save_file(storage, file, metadata)
    return metadata


@router.delete(
    "/{file_id}",
    summary="Удалить файл",
    description="Удаляет файл по UUID. Повторный вызов для того же UUID также возвращает успех.",
    response_model=DeletedFile,
)
def delete_file(file_id: FileId, storage: Storage, db: Database):
    lock_file(db, file_id)
    storage.delete(file_id)
    return DeletedFile(id=file_id)
