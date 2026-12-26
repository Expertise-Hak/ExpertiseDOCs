"""Manual tracking of external reviews. A response starts a new round, never a vote."""
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, File, Form as FormField, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import conclusions
from app.auth import get_current_user, require_role
from app.database import get_db
from app.material_pdf import validate_pdf
from app.tables import (AssignmentStatus, Expert, FileType, FinalConclusion, Form, FormAssignment, FormEvent,
                        FormStatus, StoredFile, User)
from app.upload_limits import MIB, UploadLimitRoute, max_upload_size_mib, validate_file_size

router = APIRouter(route_class=UploadLimitRoute, tags=["External review"])


class Step(BaseModel):
    event_id: int = Field(strict=True, gt=0)
    stage: Literal["waiting", "po", "feu", "cispt", "approved", "returned", "sent"]
    note: str = Field(default="", max_length=4000)
    recipient: str = Field(default="", max_length=255)
    reference: str = Field(default="", max_length=500)


def latest(db, fid):
    return db.execute(text("""
        SELECT stage, note, recipient, reference, created_at, file_id, submission_version
        FROM external_review_events WHERE form_id=:fid AND submission_version=(
            SELECT max(version) FROM form_submissions WHERE form_id=:fid)
        ORDER BY id DESC LIMIT 1
    """), dict(fid=fid)).mappings().first()


def latest_events(db, fid):
    return [dict(row) for row in db.execute(text("""
        SELECT stage, note, recipient, reference, created_at, file_id, submission_version
        FROM external_review_events WHERE form_id=:fid ORDER BY submission_version, id
    """), dict(fid=fid)).mappings()]


def required(db, fid):
    edition = conclusions.current_edition(db, fid)
    if edition:
        return any(mark["action"] == "disagree" for mark in edition["marks"])
    rows = db.execute(text("""
        SELECT r.opinion FROM opinion_records r JOIN form_assignments a ON a.id=r.assignment_id
        WHERE a.form_id=:fid AND a.status='completed' AND r.confirmed
          AND a.submission_version=(SELECT max(version) FROM form_submissions WHERE form_id=:fid)
    """), dict(fid=fid)).scalars().all()
    if not rows or any("Ж" in row["wording"] for row in rows):
        return False
    return (any("Д" in row["wording"] for row in rows) or
            len({(row["decision"], frozenset(row["wording"]) - {"А", "Б"}) for row in rows}) > 1)


def record(db, form, user, stage, note, recipient, reference, target, file_id=None):
    db.execute(text("""
        INSERT INTO external_review_events(form_id,submission_version,actor_id,stage,note,recipient,reference,file_id)
        VALUES (:fid,(SELECT max(version) FROM form_submissions WHERE form_id=:fid),:uid,:stage,:note,:recipient,:ref,:file)
    """), dict(fid=form.id, uid=user.id, stage=stage, note=note, recipient=recipient, ref=reference, file=file_id))
    db.add(FormEvent(form_id=form.id, actor_id=user.id, action="external_" + stage,
                     from_status=form.status.value, to_status=target.value))
    form.status = target
    form.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"stage": stage}


def check_revision(db, form, event_id):
    current = db.query(
        FormEvent.id).filter_by(form_id=form.id).order_by(FormEvent.id.desc()).limit(1).scalar()
    if current != event_id:
        raise HTTPException(409, "Этап изменился. Обновите заявку")


@router.post("/forms/{fid}/external")
def advance(fid: int, step: Step, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    secretary = user.role.code == "IECC_secretary"
    if not secretary and (user.role.code != "author" or step.stage != "po"):
        raise HTTPException(403, "Недоступное действие")
    form = conclusions.lock_form(db, fid)
    if not secretary and form.author_id != user.id:
        raise HTTPException(404, "Заявка не найдена")
    check_revision(db, form, step.event_id)
    note = step.note.strip()
    if step.stage == "waiting":
        if form.status != FormStatus.AWAITING_APPROVEMENT or not required(db, fid):
            raise HTTPException(409, "Нет основания для внешнего рассмотрения")
        if not step.recipient.strip() or len(note) < 3:
            raise HTTPException(422, "Укажите адресата уведомления и основание")
        return record(db, form, user, step.stage, note, step.recipient.strip(), "", FormStatus.EXTERNAL)
    state = latest(db, fid)
    allowed = {"waiting": ["po"], "returned": ["po"], "po": ["feu", "returned"],
               "feu": ["cispt", "returned"], "cispt": ["approved", "returned"], "approved": ["sent"]}
    if form.status != FormStatus.EXTERNAL or not state or step.stage not in allowed.get(state.stage, []):
        raise HTTPException(409, "Нарушена последовательность согласования служебной записки")
    reference = step.reference.strip() if step.stage == "po" else state.reference
    if not reference or (step.stage in ("returned", "sent") and len(note) < 3):
        raise HTTPException(422, "Укажите номер СЗ, причину возврата или получателя материалов")
    return record(db, form, user, step.stage, note, state.recipient, reference, FormStatus.EXTERNAL)


@router.post("/secretary/forms/{fid}/external-result")
def finish(fid: int, file: UploadFile = File(...), event_id: int = FormField(...),
           note: str = FormField(...), db: Session = Depends(get_db),
           user: User = Depends(require_role("IECC_secretary"))):
    from app.main import save_stored_file
    content = file.file.read(max_upload_size_mib() * MIB + 1)
    validate_file_size(len(content), max_upload_size_mib())
    if not 3 <= len(note.strip()) <= 4000:
        raise HTTPException(422, "Укажите результат внешнего рассмотрения")
    validate_pdf(BytesIO(content))
    form = conclusions.lock_form(db, fid)
    check_revision(db, form, event_id)
    state = latest(db, fid)
    if form.status != FormStatus.EXTERNAL or not state or state.stage != "sent":
        raise HTTPException(409, "Сначала подтвердите отправку материалов")
    team = db.query(FormAssignment).filter_by(form_id=fid, submission_version=state.submission_version,
                                              status=AssignmentStatus.COMPLETED).all()
    if not team:
        raise HTTPException(409, "Состав комиссии не найден")
    for member in team:
        member.status = AssignmentStatus.CANCELLED
        db.add(FormAssignment(form_id=fid, expert_id=member.expert_id, assigned_by=user.id,
                              submission_version=state.submission_version))
    db.query(FinalConclusion).filter(FinalConclusion.form_id == fid,
        FinalConclusion.status.in_(("draft", "submitted"))).update(
        {"status": "rejected", "rejection_reason": "Повторное рассмотрение после внешнего ответа"})
    stored, path = save_stored_file(db, "external-response.pdf", FileType.RESEARCH, content, user.id)
    try:
        return record(db, form, user, "result", note.strip(), state.recipient, state.reference,
                      FormStatus.UNDER_REVIEW, stored.id)
    except Exception:
        path.unlink(missing_ok=True)
        raise


@router.get("/forms/{fid}/external-result")
def response_pdf(fid: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    is_author = False
    if user.role.code == "author":
        is_author = db.query(Form.id).filter(
            Form.id == fid, Form.author_id == user.id, Form.deleted_at.is_(None)
        ).first() is not None
        if not is_author:
            raise HTTPException(404, "Ответ не найден")
    state = latest(db, fid)
    if not state or state.stage != "result":
        raise HTTPException(404, "Ответ не найден")
    is_expert = user.role.code == "expert" and db.query(FormAssignment).join(Expert).join(
        Form, Form.id == FormAssignment.form_id
    ).filter(
        FormAssignment.form_id == fid, FormAssignment.status == AssignmentStatus.ACTIVE,
        FormAssignment.submission_version == state.submission_version, Expert.user_id == user.id,
        Form.status == FormStatus.UNDER_REVIEW
    ).first() is not None
    if user.role.code != "IECC_secretary" and not (is_author or is_expert):
        raise HTTPException(403, "Нет доступа к ответу")
    stored = db.get(StoredFile, state.file_id)
    if not stored or not Path(stored.storage_path).is_file():
        raise HTTPException(404, "Ответ недоступен")
    return FileResponse(stored.storage_path, media_type="application/pdf", headers={"Cache-Control": "no-store"})
