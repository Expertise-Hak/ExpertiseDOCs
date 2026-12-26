import logging
import os
import re
from pathlib import PurePath
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Path, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import UUID4, BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.auth import get_current_user
from app.database import get_db
from app.file_storage import DOWNLOAD_URL_TTL_SECONDS, FileStorage, get_file_storage
from app.tables import User
from app.upload_limits import UploadLimitRoute, max_upload_size_mib, validate_file_size


logger = logging.getLogger(__name__)
DEFAULT_UPLOAD_EXTENSIONS = ".docx,.odt,.pdf,.rtf"
MIME_TYPE = re.compile(r"[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+", re.IGNORECASE | re.ASCII)


class FileMetadata(BaseModel):
    id: UUID4 = Field(description="UUID файла для скачивания, замены и удаления.")
    filename: str = Field(description="Имя файла, переданное в multipart-поле file.")
    content_type: str = Field(description="MIME-тип файла, например application/pdf.")
    size_bytes: int = Field(description="Размер содержимого файла в байтах.", ge=1)


class DeletedFile(BaseModel):
    id: UUID4 = Field(description="UUID файла, который больше недоступен по этому API.")


class FileDownloadLink(BaseModel):
    url: str = Field(
        description=f"Подписанная ссылка Timeweb S3 со сроком действия {DOWNLOAD_URL_TTL_SECONDS // 60} минут.",
        json_schema_extra={"format": "uri"},
    )


class ErrorResponse(BaseModel):
    detail: str = Field(description="Текст причины ошибки.")


class S3FileRoute(UploadLimitRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handle_file_request(request: Request):
            try:
                return await handle(request)
            except RequestValidationError as exc:
                errors = [
                    f"{'.'.join(map(str, error['loc']))}: {error['msg']}"
                    for error in exc.errors()
                ]
                return JSONResponse(status_code=422, content={"detail": "; ".join(errors)})

        return handle_file_request


def error(description: str):
    return {"model": ErrorResponse, "description": description}


router = APIRouter(
    prefix="/files/s3",
    tags=["Файлы S3"],
    route_class=S3FileRoute,
    dependencies=[Depends(get_current_user)],
    responses={
        401: error("Токен доступа недействителен."),
        403: error("Отсутствует токен доступа или у пользователя нет доступа к API."),
        422: error("Ошибка валидации пути или данных запроса."),
        502: error("Ошибка обращения к Timeweb S3."),
        503: error("Файловый API не настроен или база блокировок недоступна."),
    },
)
upload_errors = {
    400: error("Некорректный multipart-запрос."),
    413: error("Превышен лимит размера файла или multipart-запроса."),
    415: error("Расширение файла отсутствует в S3_ALLOWED_EXTENSIONS."),
}
not_found = {404: error("Файл с указанным UUID отсутствует.")}

IncomingFile = Annotated[
    UploadFile,
    File(description="Непустой файл. Лимит задаёт MAX_UPLOAD_SIZE_MIB. Имя передаётся в filename, MIME-тип в Content-Type части."),
]
FileId = Annotated[UUID4, Path(description="UUID, полученный при загрузке файла.")]
Storage = Annotated[FileStorage, Depends(get_file_storage)]
Database = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def allowed_upload_extensions():
    return frozenset(
        "." + value.strip().casefold().lstrip(".")
        for value in os.getenv("S3_ALLOWED_EXTENSIONS", DEFAULT_UPLOAD_EXTENSIONS).split(",")
        if value.strip()
    )


def file_metadata(file_id: UUID, file: UploadFile) -> FileMetadata:
    if not file.size:
        raise HTTPException(422, "Файл пуст")
    validate_file_size(file.size, max_upload_size_mib())
    filename = file.filename or ""
    if (
        not filename.strip() or filename.strip() in {".", ".."}
        or len(filename.encode()) > 255 or any(char in filename for char in "/\\")
        or any(ord(char) < 32 or ord(char) == 127 for char in filename)
    ):
        raise HTTPException(422, "Требуется имя файла без пути и управляющих символов, до 255 байт")
    allowed = allowed_upload_extensions()
    if PurePath(filename).suffix.casefold() not in allowed:
        raise HTTPException(415, "Допустимые расширения S3: " + ", ".join(sorted(allowed)))
    content_type = file.content_type or "application/octet-stream"
    if (
        len(content_type) > 255
        or not MIME_TYPE.fullmatch(content_type.partition(";")[0].strip())
        or not all(32 <= ord(char) < 127 for char in content_type)
    ):
        raise HTTPException(422, "Требуется корректный MIME-тип файла")
    return FileMetadata(id=file_id, filename=filename, content_type=content_type, size_bytes=file.size)


def save_file(storage: FileStorage, owner_id: int, file: UploadFile, metadata: FileMetadata):
    storage.put(owner_id, metadata.id, file.file, metadata.filename, metadata.content_type, metadata.size_bytes)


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
def upload_file(file: IncomingFile, storage: Storage, user: CurrentUser):
    metadata = file_metadata(uuid4(), file)
    save_file(storage, user.id, file, metadata)
    return metadata


@router.get(
    "/{file_id}",
    summary="Получить ссылку на файл",
    description="Возвращает временную ссылку на файл текущего пользователя в JSON.",
    response_model=FileDownloadLink,
    responses=not_found,
)
def get_file_link(file_id: FileId, storage: Storage, user: CurrentUser, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return FileDownloadLink(url=storage.download_url(user.id, file_id))


@router.put(
    "/{file_id}",
    summary="Заменить файл",
    description="Заменяет содержимое, имя и MIME-тип существующего файла. UUID сохраняется.",
    response_model=FileMetadata,
    responses={**upload_errors, **not_found},
)
def replace_file(file_id: FileId, file: IncomingFile, storage: Storage, db: Database, user: CurrentUser):
    metadata = file_metadata(file_id, file)
    lock_file(db, file_id)
    storage.head(user.id, file_id)
    save_file(storage, user.id, file, metadata)
    return metadata


@router.delete(
    "/{file_id}",
    summary="Удалить файл",
    description="Удаляет файл по UUID. Повторный вызов для того же UUID также возвращает успех.",
    response_model=DeletedFile,
)
def delete_file(file_id: FileId, storage: Storage, db: Database, user: CurrentUser):
    lock_file(db, file_id)
    storage.delete(user.id, file_id)
    return DeletedFile(id=file_id)
