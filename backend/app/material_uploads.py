import asyncio
import hashlib
import logging
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form as MultipartField, HTTPException, Path as PathParam, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, text
from sqlalchemy.exc import DBAPIError, SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException
from urllib.parse import quote

from app.auth import require_role
from app.database import engine, get_db, session
from app.file_storage import get_file_storage
from app.files import allowed_upload_extensions
from app.material_pdf import convert_to_pdf, validate_pdf
from app.schemes import FormDraftUpdate, FormFileOut
from app.tables import AuthorCertificate, AuthorDetails, FileType, Form, FormStatus, StoredFile, User
from app.upload_limits import MIB, UploadLimitRoute, max_upload_size_mib, validate_file_size


logger = logging.getLogger(__name__)
EDITABLE = (FormStatus.DRAFT, FormStatus.REJECTED)
ACTIVE = ("queued", "processing")
BASE_PATH = "/forms/{form_id}/material-uploads"
author = require_role("author")
Stage = Literal["upload", "conversion", "storage", "attachment"]
MIME_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".odt": "application/vnd.oasis.opendocument.text",
    ".rtf": "application/rtf",
}


class MaterialUploadError(BaseModel):
    stage: Stage = Field(description="Этап сбоя: приём файла, конвертация, запись в S3 или привязка к заявке.")
    code: str = Field(description="Стабильный машиночитаемый код причины.")
    message: str = Field(description="Описание причины сбоя на указанном этапе. Секреты и внутренние пути не передаются.")


class MaterialUploadErrorResponse(BaseModel):
    detail: MaterialUploadError = Field(description="Структурированная диагностика ошибки запроса.")


class MaterialUploadStatus(BaseModel):
    id: UUID = Field(description="UUID фоновой задачи для опроса её статуса. Это не ID файла.")
    form_id: int = Field(description="Числовой ID черновика заявки, к которому привязывается материал.")
    state: Literal["queued", "processing", "succeeded", "failed"] = Field(
        description="Задача ожидает, обрабатывается, успешно привязала файл или завершилась ошибкой.")
    stage: Stage = Field(description="Текущий этап обработки или этап, на котором задача завершилась ошибкой.")
    file: FormFileOut | None = Field(description="Опубликованное вложение и его числовой file.id после успешного завершения.")
    error: MaterialUploadError | None = Field(description="Диагностика терминального сбоя. В остальных состояниях null.")
    updated_at: datetime = Field(description="Дата и время последнего изменения состояния задачи.")


class MaterialUploadRoute(UploadLimitRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def handler(request):
            try:
                return await handle(request)
            except RequestValidationError:
                return JSONResponse(status_code=422, content={"detail": {
                    "stage": "upload", "code": "invalid_request", "message": "Некорректные поля запроса загрузки.",
                }})
            except (SQLAlchemyError, OSError) as exc:
                logger.warning("Material upload request could not access staging", exc_info=True)
                raise HTTPException(503, {
                    "stage": "upload", "code": "staging_unavailable",
                    "message": "Не удалось принять файл во временное хранилище. Повторите попытку.",
                }) from exc
            except StarletteHTTPException as error:
                if isinstance(error.detail, dict):
                    raise
                stage = "attachment" if error.status_code == 409 else "upload"
                codes = {400: "invalid_upload", 401: "unauthorized", 403: "forbidden", 404: "not_found",
                         409: "form_changed", 413: "size_limit", 415: "unsupported_extension", 422: "invalid_file"}
                raise HTTPException(error.status_code, {
                    "stage": stage, "code": codes.get(error.status_code, "request_failed"), "message": error.detail,
                }, headers=error.headers) from error

        return handler


router = APIRouter(tags=["Материалы заявки"], route_class=MaterialUploadRoute, responses={
    code: {"model": MaterialUploadErrorResponse} for code in (400, 401, 403, 404, 409, 413, 415, 422, 503)
})
JOB_FIELDS = """
    id, form_id, owner_id, name, checksum, replace_file_id, state, stage,
    attempt_id, original_object_id, pdf_object_id, file_id, error_code, error_message, updated_at
"""


def material_storage():
    return get_file_storage().materials()


def job_by_id(db, job_id):
    return db.execute(text(f"SELECT {JOB_FIELDS} FROM material_uploads WHERE id=:id"),
                      {"id": job_id}).mappings().one_or_none()


def response_for(db, job):
    return MaterialUploadStatus(
        id=job["id"], form_id=job["form_id"], state=job["state"], stage=job["stage"], updated_at=job["updated_at"],
        file=FormFileOut.model_validate(db.get(StoredFile, job["file_id"])) if job["file_id"] else None,
        error=MaterialUploadError(stage=job["stage"], code=job["error_code"], message=job["error_message"])
        if job["error_code"] else None,
    )


def current_material_ids(db, form):
    material_ids = set(db.scalars(db.query(StoredFile.id).filter(
        StoredFile.id.in_(form.files_id or []), StoredFile.type == FileType.MATERIAL,
        StoredFile.deleted_at.is_(None),
    ).statement))
    return [file_id for file_id in (form.files_id or []) if file_id in material_ids]


def upload_in_progress(db, form_id):
    return db.execute(text("""
        SELECT EXISTS (SELECT 1 FROM material_uploads WHERE form_id=:form AND state IN ('queued', 'processing'))
    """), {"form": form_id}).scalar_one()


def form_for_upload(db, owner_id, form_id):
    form = db.query(Form).filter_by(id=form_id, author_id=owner_id, deleted_at=None).with_for_update(of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    if form.status not in EDITABLE:
        raise HTTPException(409, "Заявка больше недоступна для загрузки материала")
    return form


@router.post(BASE_PATH, status_code=202, response_model=MaterialUploadStatus, summary="Принять материал в фоновую обработку")
def start(
    form_id: Annotated[int, PathParam(gt=0, description="ID черновика заявки автора.")],
    response: Response,
    file: Annotated[UploadFile, File(description="Исходный DOCX, ODT, PDF или RTF. Размер ограничен MAX_UPLOAD_SIZE_MIB.")],
    request_id: Annotated[UUID, MultipartField(description="UUID запроса. Для повтора того же файла используйте тот же UUID.")],
    revision: Annotated[int, MultipartField(gt=0, description="Текущая ревизия черновика из FormResponse.revision.")],
    replace_file_id: Annotated[int | None, MultipartField(gt=0, description="Числовой ID заменяемого материала. Отсутствует при первой загрузке.")] = None,
    db: Session = Depends(get_db),
    user: User = Depends(author),
):
    from app.main import latest_event_id, validate_file_content

    name = file.filename or ""
    if not name.strip() or len(name.encode()) > 255 or any(c in "/\\" or ord(c) < 32 or ord(c) == 127 for c in name):
        raise HTTPException(422, "Некорректное имя файла")
    limit = max_upload_size_mib()
    content = file.file.read(limit * MIB + 1)
    validate_file_size(len(content), limit)
    if not content:
        raise HTTPException(422, "Пустой файл")
    validate_file_content(name, FileType.MATERIAL, content)
    suffix = Path(name).suffix.casefold()
    if suffix not in allowed_upload_extensions():
        raise HTTPException(415, "Расширение файла запрещено настройками файлового хранилища")
    if suffix == ".pdf":
        validate_pdf(BytesIO(content))

    checksum = hashlib.sha256(content).hexdigest()
    form = form_for_upload(db, user.id, form_id)
    existing = job_by_id(db, request_id)
    response.headers["Cache-Control"] = "no-store"
    if existing:
        if (existing["form_id"], existing["owner_id"], existing["name"], existing["checksum"], existing["replace_file_id"]
                ) != (form_id, user.id, name, checksum, replace_file_id):
            raise HTTPException(409, "UUID запроса уже относится к другой загрузке")
        return response_for(db, existing)
    materials = current_material_ids(db, form)
    if latest_event_id(db, form_id) != revision or (materials[0] if materials else None) != replace_file_id:
        raise HTTPException(409, "Материал или заявка изменились. Обновите карточку.")
    if upload_in_progress(db, form_id):
        raise HTTPException(409, "Материал этой заявки уже обрабатывается")
    inserted = db.execute(text("""
        INSERT INTO material_uploads(id, form_id, owner_id, name, checksum, replace_file_id, payload)
        VALUES (:id, :form, :owner, :name, :checksum, :replace, :payload)
        ON CONFLICT (id) DO NOTHING RETURNING id
    """), dict(id=request_id, form=form_id, owner=user.id, name=name, checksum=checksum,
               replace=replace_file_id, payload=content)).scalar()
    if not inserted:
        raise HTTPException(409, "UUID запроса уже используется")
    status = response_for(db, job_by_id(db, request_id))
    db.commit()
    return status


@router.get(BASE_PATH, response_model=MaterialUploadStatus | None, summary="Найти текущую задачу загрузки материала")
def active_upload(
    form_id: Annotated[int, PathParam(gt=0, description="Числовой ID черновика заявки автора.")],
    response: Response, db: Session = Depends(get_db), user: User = Depends(author),
):
    form_for_upload(db, user.id, form_id)
    response.headers["Cache-Control"] = "no-store"
    job = db.execute(text(f"""
        SELECT {JOB_FIELDS} FROM material_uploads
        WHERE owner_id=:owner AND form_id=:form AND state IN ('queued', 'processing')
    """), dict(owner=user.id, form=form_id)).mappings().one_or_none()
    return response_for(db, job) if job else None


@router.get(BASE_PATH + "/{task_id}", response_model=MaterialUploadStatus, summary="Получить статус фоновой загрузки")
def upload_status(
    form_id: Annotated[int, PathParam(gt=0, description="Числовой ID заявки автора.")],
    task_id: Annotated[UUID, PathParam(description="UUID задачи, возвращённый POST загрузки.")],
    response: Response, db: Session = Depends(get_db), user: User = Depends(author),
):
    job = job_by_id(db, task_id)
    if not job or job["form_id"] != form_id or job["owner_id"] != user.id:
        raise HTTPException(404, "Задача загрузки не найдена")
    response.headers["Cache-Control"] = "no-store"
    return response_for(db, job)


def enqueue_deletions(db, owner_id, *objects, repeat=False):
    for object_id in set(objects) - {None}:
        db.execute(text("""
            INSERT INTO material_object_deletions(object_id, owner_id, repeat_delete) VALUES (:id, :owner, :repeat)
            ON CONFLICT (object_id) DO NOTHING
        """), dict(id=object_id, owner=owner_id, repeat=repeat))


def remove_form_materials(db, form):
    # Keep numeric IDs and submitted snapshots, but immediately revoke downloads.
    rows = db.execute(text("""
        UPDATE files SET deleted_at=clock_timestamp()
        WHERE material_form_id=:form AND uploaded_by=:owner AND deleted_at IS NULL
        RETURNING original_object_id, pdf_object_id
    """), dict(form=form.id, owner=form.author_id)).all()
    for original, pdf in rows:
        enqueue_deletions(db, form.author_id, original, pdf)


def discard_unsubmitted_materials(db, form, removed_ids):
    for file_id in removed_ids:
        row = db.execute(text("""
            UPDATE files f SET deleted_at=clock_timestamp()
            WHERE f.id=:file AND f.material_form_id=:form AND f.deleted_at IS NULL
              AND NOT EXISTS (
                SELECT 1 FROM form_submissions s WHERE s.form_id=:form
                  AND s.files @> jsonb_build_array(jsonb_build_object('id', f.id))
              )
            RETURNING f.original_object_id, f.pdf_object_id
        """), dict(file=file_id, form=form.id)).one_or_none()
        if row:
            enqueue_deletions(db, form.author_id, *row)


def fail(db, job_id, attempt_id, stage, code, message):
    db.rollback()
    # Fence a disconnected worker and a late failure after a successful commit.
    row = db.execute(text("""
        UPDATE material_uploads SET state='failed', stage=:stage, payload=NULL, error_code=:code,
               error_message=:message, updated_at=clock_timestamp()
        WHERE id=:id AND attempt_id IS NOT DISTINCT FROM :attempt AND state IN ('queued', 'processing')
        RETURNING owner_id, original_object_id, pdf_object_id
    """), dict(id=job_id, attempt=attempt_id, stage=stage, code=code, message=message)).one_or_none()
    if row:
        owner_id, original_id, pdf_id = row
        enqueue_deletions(db, owner_id, original_id, pdf_id, repeat=True)
    db.commit()


def lock_target(db, job):
    form = form_for_upload(db, job["owner_id"], job["form_id"])
    materials = current_material_ids(db, form)
    if (materials[0] if materials else None) != job["replace_file_id"]:
        raise HTTPException(409, "Материал заявки уже изменился")
    return form


def attach(db, job, attempt_id, length, original_id, pdf_id):
    from app.main import apply_form_data, record_form_event

    form = lock_target(db, job)
    live = db.execute(text("""
        SELECT 1 FROM material_uploads WHERE id=:id AND attempt_id=:attempt AND state='processing' FOR UPDATE
    """), dict(id=job["id"], attempt=attempt_id)).scalar()
    if not live:
        db.rollback()
        return
    stored = StoredFile(
        name=job["name"], type=FileType.MATERIAL, size=length, checksum=job["checksum"],
        uploaded_by=job["owner_id"], material_form_id=form.id,
        original_object_id=original_id, pdf_object_id=pdf_id,
    )
    db.add(stored)
    db.flush()
    files = [item for item in (form.files_id or []) if item != job["replace_file_id"]] + [stored.id]
    apply_form_data(db, form, FormDraftUpdate(file_ids=files), partial=True)
    if job["replace_file_id"] is not None:
        details = db.get(AuthorDetails, form.id)
        latest = db.query(func.max(AuthorCertificate.version)).filter_by(form_id=form.id).scalar()
        if details and latest:
            details.invalidated_through = max(details.invalidated_through, latest)
    form.updated_at = datetime.now(timezone.utc)
    record_form_event(db, form, job["owner_id"], "draft_saved", form.status, form.status)
    db.execute(text("""
        UPDATE material_uploads SET state='succeeded', stage='attachment', payload=NULL, file_id=:file,
            updated_at=clock_timestamp() WHERE id=:id
    """), dict(file=stored.id, id=job["id"]))
    db.commit()


def process(db, job):
    # A previous process may have died after starting its PUT. This job is not
    # published until both objects and the attachment are committed.
    attempt_id = job["attempt_id"]
    if job["original_object_id"] is not None:
        fail(db, job["id"], attempt_id, job["stage"], "interrupted",
             "Предыдущая обработка была прервана. Загрузите файл снова.")
        return
    stage = "attachment"
    try:
        lock_target(db, job)
        new_attempt_id = uuid4()
        content = db.execute(text("""
            UPDATE material_uploads SET state='processing', stage='conversion', attempt_id=:attempt,
                   updated_at=clock_timestamp()
            WHERE id=:id AND attempt_id IS NOT DISTINCT FROM :previous AND state IN ('queued', 'processing')
            RETURNING payload
        """), dict(id=job["id"], attempt=new_attempt_id, previous=attempt_id)).scalar()
        db.commit()
        if content is None:
            return

        attempt_id = new_attempt_id
        stage = "conversion"
        suffix = Path(job["name"]).suffix.casefold()
        pdf = convert_to_pdf(bytes(content), suffix)

        stage = "attachment"
        lock_target(db, job)
        original_id = uuid4()
        pdf_id = original_id if suffix == ".pdf" else uuid4()
        reserved = db.execute(text("""
            UPDATE material_uploads SET stage='storage', original_object_id=:original, pdf_object_id=:pdf,
                   updated_at=clock_timestamp()
            WHERE id=:id AND attempt_id=:attempt AND state='processing' RETURNING id
        """), dict(id=job["id"], attempt=attempt_id, original=original_id, pdf=pdf_id)).scalar()
        db.commit()
        if not reserved:
            return

        stage = "storage"
        storage = material_storage()
        storage.put(job["owner_id"], original_id, BytesIO(content), job["name"], MIME_TYPES[suffix], len(content))
        if pdf_id != original_id:
            storage.put(job["owner_id"], pdf_id, BytesIO(pdf), Path(job["name"]).stem + ".pdf", "application/pdf", len(pdf))
        stage = "attachment"
        attach(db, job, attempt_id, len(content), original_id, pdf_id)
    except HTTPException as exc:
        code = {"attachment": "form_changed", "conversion": "conversion_failed", "storage": "storage_write_failed"}[stage]
        fail(db, job["id"], attempt_id, stage, code, str(exc.detail))
    except Exception as exc:
        if isinstance(exc, DBAPIError) and exc.connection_invalidated:
            # The advisory lock was lost. Let another worker recover from the last
            # committed phase before attempting any mutation or compensation.
            raise
        logger.exception("Material upload %s failed at %s", job["id"], stage)
        fail(db, job["id"], attempt_id, stage, "processing_failed", "Внутренняя ошибка обработки файла")


def work_once():
    # A session advisory lock survives the short stage commits and is released
    # when the worker process exits. No form row is held during conversion or S3.
    with engine.connect() as connection, Session(bind=connection) as db:
        ids = db.execute(text("""
            SELECT id FROM material_uploads WHERE state IN ('queued', 'processing')
            ORDER BY created_at LIMIT 32
        """)).scalars().all()
        db.commit()
        for job_id in ids:
            key = "material-upload:" + str(job_id)
            try:
                claimed = db.execute(text("SELECT pg_try_advisory_lock(hashtextextended(:key, 0))"), {"key": key}).scalar_one()
                db.commit()
            except Exception:
                connection.invalidate()
                raise
            if not claimed:
                continue
            try:
                job = job_by_id(db, job_id)
                db.commit()
                if job and job["state"] in ACTIVE:
                    process(db, job)
                    return True
            finally:
                try:
                    db.rollback()
                    if not connection.invalidated:
                        db.execute(text("SELECT pg_advisory_unlock(hashtextextended(:key, 0))"), {"key": key})
                        db.commit()
                except Exception:
                    connection.invalidate()
    return False


def delete_once():
    with session() as db:
        row = db.execute(text("""
            SELECT object_id, owner_id, repeat_delete FROM material_object_deletions
            WHERE retry_after <= clock_timestamp()
            ORDER BY retry_after, object_id LIMIT 1 FOR UPDATE SKIP LOCKED
        """)).mappings().one_or_none()
        if not row:
            return False
        try:
            material_storage().delete(row["owner_id"], row["object_id"])
        except HTTPException:
            db.execute(text("""
                UPDATE material_object_deletions SET retry_after=clock_timestamp()+interval '1 minute'
                WHERE object_id=:id
            """), {"id": row["object_id"]})
        else:
            if row["repeat_delete"]:
                # An S3 timeout can finish the original PUT after we deleted its key.
                db.execute(text("""
                    UPDATE material_object_deletions
                    SET repeat_delete=false, retry_after=clock_timestamp()+interval '5 minutes'
                    WHERE object_id=:id
                """), {"id": row["object_id"]})
            else:
                db.execute(text("DELETE FROM material_object_deletions WHERE object_id=:id"), {"id": row["object_id"]})
        db.commit()
        return True


async def run_worker(action):
    while True:
        try:
            processed = await asyncio.to_thread(action)
        except Exception:
            logger.exception("Material worker error")
            processed = False
        if not processed:
            await asyncio.sleep(1)


def stream_material(source, *, pdf=False, disposition="inline"):
    object_id = source.pdf_object_id if pdf else source.original_object_id
    name = Path(source.name).stem + ".pdf" if pdf else source.name
    result = material_storage().get(source.uploaded_by, object_id)
    body = result["Body"]

    def content():
        try:
            yield from body.iter_chunks(chunk_size=64 * 1024)
        finally:
            body.close()

    return StreamingResponse(content(), media_type=MIME_TYPES[Path(name).suffix.casefold()], headers={
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(name, safe='')}",
        "Content-Length": str(result["ContentLength"]),
    })
