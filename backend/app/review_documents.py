import asyncio
import logging
import os
from io import BytesIO
from pathlib import Path
from urllib.parse import quote
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form as MultipartField, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_role
from app.database import get_db, session
from app.dependencies.permissions import get_expert_assignment, get_owned_form, get_secretary_form, secretary_visible_forms
from app.file_storage import FileStorage, get_file_storage
from app.material_uploads import stream_material
from app.material_pdf import material_pdf_path, validate_pdf
from app.review_hints import LocalModel, analyze
from app.tables import AssignmentStatus, FileType, Form, FormStatus, StoredFile, User
from app.upload_limits import MIB, UploadLimitRoute, max_upload_size_mib, validate_file_size


logger = logging.getLogger(__name__)
router = APIRouter(route_class=UploadLimitRoute)
expert = require_role("expert")
author = require_role("author")
PATH = "/expert/assignments/{assignment_id}/documents/{file_id}/review"


def review_storage():
    return get_file_storage().reviews()


def own_material(db: Session, user: User, assignment_id: int, file_id: int, lock: bool = False):
    assignment = get_expert_assignment(db, user.id, assignment_id)
    forms = db.query(Form).filter(Form.id == assignment.form_id)
    form = (forms.with_for_update() if lock else forms).first()
    if not form or form.status != FormStatus.UNDER_REVIEW:
        raise HTTPException(409, "Заявка не находится на экспертизе")
    if lock:
        db.refresh(assignment)
        if assignment.status != AssignmentStatus.ACTIVE:
            raise HTTPException(404, "Назначение завершено")
    source = db.get(StoredFile, file_id)
    if not source or source.deleted_at is not None or source.type != FileType.MATERIAL or source.uploaded_by != form.author_id or file_id not in (form.files_id or []):
        raise HTTPException(404, "Материал не найден в назначении")
    return source


def versions(db: Session, assignment_id: int, file_id: int):
    return db.execute(text("""
        SELECT version, object_id, owner_id, filename, created_at
        FROM review_document_versions
        WHERE assignment_id=:assignment AND source_file_id=:file
        ORDER BY version DESC
    """), dict(assignment=assignment_id, file=file_id)).mappings().all()


def latest_versions(db: Session, assignment_id: int) -> dict[int, int]:
    return dict(db.execute(text("""
        SELECT source_file_id, max(version) FROM review_document_versions
        WHERE assignment_id=:assignment GROUP BY source_file_id
    """), dict(assignment=assignment_id)).tuples().all())


def assert_available(rows, missing: str):
    if not rows:
        return
    storage = review_storage()
    for row in rows:
        try:
            storage.head(row["owner_id"], row["object_id"])
        except HTTPException as exc:
            if exc.status_code == 404:
                raise HTTPException(409, missing) from exc
            raise


def assert_latest_available(db: Session, assignment_id: int):
    rows = db.execute(text("""
        SELECT DISTINCT ON (source_file_id) owner_id, object_id FROM review_document_versions
        WHERE assignment_id=:assignment ORDER BY source_file_id, version DESC
    """), dict(assignment=assignment_id)).mappings().all()
    assert_available(rows, "Последний черновик недоступен. Откройте резервную версию и сохраните её заново.")


def stream_pdf(storage: FileStorage, row, disposition: str = "inline"):
    obj = storage.get(row["owner_id"], row["object_id"])
    body = obj["Body"]

    def content():
        try:
            yield from body.iter_chunks(chunk_size=64 * 1024)
        finally:
            body.close()

    return StreamingResponse(content(), media_type="application/pdf", headers={
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(row['filename'], safe='')}",
        "Content-Length": str(obj["ContentLength"]),
    })


def delete_expired(db: Session, storage: FileStorage):
    # The queue is committed with the new version. A failed S3 delete is retried
    # after a subsequent save and never makes a committed version look unsaved.
    rows = db.execute(text("""
        SELECT object_id, owner_id FROM review_document_deletions WHERE retry_after <= clock_timestamp()
        ORDER BY retry_after, object_id LIMIT 20 FOR UPDATE SKIP LOCKED
    """)).mappings().all()
    for row in rows:
        try:
            storage.delete(row["owner_id"], row["object_id"])
        except HTTPException:
            db.execute(text("""
                UPDATE review_document_deletions SET retry_after=clock_timestamp() + interval '5 minutes'
                WHERE object_id=:object
            """), {"object": row["object_id"]})
            continue
        db.execute(text("DELETE FROM review_document_deletions WHERE object_id=:object"), {"object": row["object_id"]})
    db.commit()


def clean_review_storage():
    with session() as db:
        delete_expired(db, review_storage())


async def retry_review_deletions():
    while True:
        try:
            if os.getenv("S3_BUCKET"):
                await asyncio.to_thread(clean_review_storage)
        except Exception:
            logger.warning("Could not retry expired review documents", exc_info=True)
        await asyncio.sleep(60)


@router.get(PATH)
def list_drafts(assignment_id: int, file_id: int, response: Response,
                db: Session = Depends(get_db), user: User = Depends(expert)):
    own_material(db, user, assignment_id, file_id)
    response.headers["Cache-Control"] = "no-store"
    return [{"version": row["version"], "saved_at": row["created_at"]} for row in versions(db, assignment_id, file_id)]


@router.get(PATH + "/pdf")
def preview(assignment_id: int, file_id: int, version: int | None = None,
            db: Session = Depends(get_db), user: User = Depends(expert)):
    source = own_material(db, user, assignment_id, file_id)
    rows = versions(db, assignment_id, file_id)
    if version != 0 and (version is not None or rows):
        row = rows[0] if version is None else next((row for row in rows if row["version"] == version), None)
        if row is None:
            raise HTTPException(404, "Версия черновика не найдена")
        return stream_pdf(review_storage(), row)

    return serve_material_pdf(source)


@router.get(PATH + "/hints", summary="Подсказки по фрагментам PDF для эксперта")
def hints(assignment_id: int, file_id: int, response: Response,
          db: Session = Depends(get_db), user: User = Depends(expert)):
    source = own_material(db, user, assignment_id, file_id)
    rows = versions(db, assignment_id, file_id)
    if rows:
        obj = review_storage().get(rows[0]["owner_id"], rows[0]["object_id"])
        body = obj["Body"]
        try:
            content = body.read(max_upload_size_mib() * MIB + 1)
        finally:
            body.close()
    elif source.pdf_object_id is not None:
        from app.material_uploads import material_storage
        obj = material_storage().get(source.uploaded_by, source.pdf_object_id)
        body = obj["Body"]
        try:
            content = body.read(max_upload_size_mib() * MIB + 1)
        finally:
            body.close()
    else:
        path = material_pdf_path(Path(source.storage_path or ""))
        content = path.read_bytes()
    validate_file_size(len(content), max_upload_size_mib())
    validate_pdf(BytesIO(content))
    model_name = os.getenv("REVIEW_HINTS_MODEL", "").strip()
    try:
        result = analyze(BytesIO(content), LocalModel(model_name) if model_name else None)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("Could not analyze PDF review hints", exc_info=True)
        raise HTTPException(422, "Не удалось прочитать текст PDF для подсказок") from exc
    response.headers["Cache-Control"] = "no-store"
    return {**result, "notice": "Подсказки требуют проверки экспертом и не влияют на решение комиссии."}


def serve_material_pdf(source: StoredFile):
    if source.deleted_at is not None:
        raise HTTPException(404, "Материал удалён")
    if source.pdf_object_id is not None:
        return stream_material(source, pdf=True)
    path = material_pdf_path(Path(source.storage_path or ""))
    return FileResponse(path, filename=Path(source.name).stem + ".pdf", media_type="application/pdf",
                        content_disposition_type="inline",
                        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.get("/files/{file_id}/prepared", summary="Скачать PDF, подготовленный для экспертизы")
def preview_prepared_material(file_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    source = db.get(StoredFile, file_id)
    if not source or source.deleted_at is not None or source.type != FileType.MATERIAL:
        raise HTTPException(404, "Материал не найден")
    if user.role.code == "author":
        allowed = source.uploaded_by == user.id
    elif user.role.code == "IECC_secretary":
        allowed = secretary_visible_forms(db.query(Form.id)).filter(
            Form.author_id == source.uploaded_by, Form.files_id.contains([file_id]),
        ).first() is not None
    else:
        allowed = False
    if not allowed:
        raise HTTPException(404, "Материал не найден")
    return serve_material_pdf(source)


@router.put(PATH)
def save_draft(assignment_id: int, file_id: int, file: UploadFile = File(...),
               expected_version: int = MultipartField(ge=0), db: Session = Depends(get_db),
               user: User = Depends(expert), storage: FileStorage = Depends(review_storage)):
    if not file.size or Path(file.filename or "").suffix.casefold() != ".pdf":
        raise HTTPException(422, "Черновик должен быть непустым PDF")
    validate_file_size(file.size, max_upload_size_mib())
    own_material(db, user, assignment_id, file_id)
    validate_pdf(file.file)
    file.file.seek(0)
    source = own_material(db, user, assignment_id, file_id, lock=True)
    rows = versions(db, assignment_id, file_id)
    actual = rows[0]["version"] if rows else 0
    if actual != expected_version:
        raise HTTPException(409, "Черновик обновлён в другой вкладке. Откройте свежую версию.")
    previous = None
    for row in rows:
        try:
            storage.head(row["owner_id"], row["object_id"])
            previous = row["version"]
            break
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
    number = actual + 1
    object_id = uuid4()
    filename = f"{Path(source.name).stem} — замечания эксперта {assignment_id}.pdf"
    try:
        storage.put(user.id, object_id, file.file, filename, "application/pdf", file.size)
        db.execute(text("""
            INSERT INTO review_document_versions(assignment_id, source_file_id, version, object_id, owner_id, filename)
            VALUES (:assignment, :file, :version, :object, :owner, :name)
        """), dict(assignment=assignment_id, file=file_id, version=number, object=object_id, owner=user.id, name=filename))
        for expired in rows:
            if expired["version"] == previous:
                continue
            db.execute(text("""
                INSERT INTO review_document_deletions(object_id, owner_id) VALUES (:object, :owner)
            """), dict(object=expired["object_id"], owner=expired["owner_id"]))
            db.execute(text("DELETE FROM review_document_versions WHERE object_id=:object"), {"object": expired["object_id"]})
        db.commit()
    except Exception:
        db.rollback()
        # If the commit failed after PostgreSQL received it, keep a referenced
        # object rather than deleting a draft that may have been committed.
        try:
            exists = db.execute(text("SELECT 1 FROM review_document_versions WHERE object_id=:object"),
                                {"object": object_id}).scalar()
            if not exists:
                storage.delete(user.id, object_id)
        except Exception:
            logger.warning("Could not verify or remove review object %s after failed save", object_id)
        raise
    try:
        delete_expired(db, storage)
    except Exception:
        db.rollback()
        logger.warning("Could not process expired review documents", exc_info=True)
    return {"version": number, "previous_version": previous}


def confirmed_documents(db: Session, form_id: int):
    return db.execute(text("""
        SELECT v.owner_id, v.object_id, v.filename, o.opinion->>'author' AS expert
        FROM review_document_versions v
        JOIN form_assignments a ON a.id=v.assignment_id AND a.status='completed'
        JOIN opinion_records o ON o.assignment_id=v.assignment_id AND o.version=v.opinion_version AND o.confirmed
        WHERE a.form_id=:form
          AND a.submission_version=(SELECT max(version) FROM form_submissions WHERE form_id=:form)
        ORDER BY a.id, v.source_file_id
    """), dict(form=form_id)).mappings().all()


@router.get("/secretary/forms/{form_id}/review-documents/{object_id}")
def preview_review(form_id: int, object_id: UUID, db: Session = Depends(get_db),
                   user: User = Depends(require_role("IECC_secretary"))):
    form = get_secretary_form(db, form_id)
    if form.status == FormStatus.AWAITING_APPROVEMENT:
        for row in confirmed_documents(db, form_id):
            if row.object_id == object_id:
                return stream_pdf(review_storage(), row)
    raise HTTPException(404, "Документ текущей экспертизы не найден")


def publish_documents(db: Session, form_id: int, return_id: int):
    rows = confirmed_documents(db, form_id)
    if not rows:
        raise HTTPException(409, "Нет подписанных PDF. Передайте рекомендации текстом.")
    assert_available(rows, "Один из подписанных PDF недоступен. Восстановите файл в хранилище перед возвратом.")
    for row in rows:
        db.execute(text("INSERT INTO returned_review_documents(return_id, object_id) VALUES (:return_id, :object)"),
                   dict(return_id=return_id, object=row["object_id"]))
    return db.execute(text("""
        SELECT count(*) FROM form_assignments a
        WHERE a.form_id=:form AND a.status='completed' AND NOT EXISTS (
            SELECT 1 FROM review_document_versions v
            WHERE v.assignment_id=a.id AND v.opinion_version IS NOT NULL
        )
    """), dict(form=form_id)).scalar_one()


def secretary_documents(db: Session, form_id: int, submission_version: int | None = None,
                        object_id: UUID | None = None):
    return db.execute(text("""
        SELECT v.assignment_id, v.object_id, v.owner_id, v.filename
        FROM review_document_versions v
        JOIN form_assignments a ON a.id=v.assignment_id AND a.status='completed'
        JOIN opinion_records o ON o.assignment_id=a.id AND o.form_id=a.form_id
            AND o.version=v.opinion_version AND o.confirmed AND o.actor_id=v.owner_id
        WHERE a.form_id=:form AND (CAST(:submission AS integer) IS NULL OR a.submission_version=:submission)
          AND (CAST(:object AS uuid) IS NULL OR v.object_id=CAST(:object AS uuid))
        ORDER BY v.assignment_id, v.source_file_id
    """), dict(form=form_id, submission=submission_version, object=object_id)).mappings().all()


@router.get("/secretary/forms/{form_id}/review-documents/{object_id}",
            summary="Просмотреть подписанный PDF эксперта по заявке")
def secretary_review_pdf(form_id: int, object_id: UUID, db: Session = Depends(get_db),
                         user: User = Depends(require_role("IECC_secretary"))):
    get_secretary_form(db, form_id)
    rows = secretary_documents(db, form_id, object_id=object_id)
    if not rows:
        raise HTTPException(404, "Подписанный PDF эксперта не найден")
    return stream_pdf(review_storage(), rows[0])


def published_documents(db: Session, form_id: int, object_id: UUID | None = None):
    return db.execute(text("""
        SELECT r.id AS return_id, v.object_id, v.owner_id, 'Замечания к материалу.pdf' AS filename
        FROM form_returns r
        JOIN returned_review_documents d ON d.return_id=r.id
        JOIN review_document_versions v ON v.object_id=d.object_id
        WHERE r.form_id=:form AND (CAST(:object AS uuid) IS NULL OR v.object_id=CAST(:object AS uuid))
        ORDER BY r.id DESC, v.assignment_id, v.source_file_id
    """), dict(form=form_id, object=object_id)).mappings().all()


@router.get("/forms/{form_id}/returned-documents/{object_id}")
def download_returned_document(form_id: int, object_id: UUID, db: Session = Depends(get_db), user: User = Depends(author)):
    get_owned_form(db, form_id, user.id)
    rows = published_documents(db, form_id, object_id)
    if not rows:
        raise HTTPException(404, "Файл с замечаниями не найден")
    return stream_pdf(review_storage(), rows[0], disposition="attachment")
