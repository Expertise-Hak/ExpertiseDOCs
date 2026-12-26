"""Registered editions are immutable. Votes belong to one specific edition."""
import json
from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth import require_role
from app.database import get_db
from app.tables import FinalConclusion, Form, FormEvent, FormStatus, User

router = APIRouter()
DECISIONS = {
    "А": "Возможна открытая публикация",
    "В": "Публикация запрещена",
    "Г": "Требуется лицензия или разрешение",
    "Е": "Требуется предварительная патентная заявка",
}


class Registration(BaseModel):
    version: int = Field(strict=True, gt=0)
    number: str = Field(min_length=1, max_length=100)
    registered_on: date


class Action(BaseModel):
    version: int = Field(strict=True, gt=0)
    action: Literal["agree", "disagree", "approve"]
    reason: str = Field(default="", max_length=2000)


def current_edition(db, fid):
    row = db.execute(text("""
        SELECT version, number, registered_on, registered_at, document
        FROM registered_conclusions WHERE form_id=:fid ORDER BY version DESC LIMIT 1
    """), {"fid": fid}).mappings().first()
    if not row:
        return None
    marks = db.execute(text("""
        SELECT actor_id, actor_name, action, reason, recorded_at FROM conclusion_confirmations
        WHERE form_id=:fid AND version=:v ORDER BY recorded_at, actor_id
    """), {"fid": fid, "v": row.version}).mappings()
    return dict(row, marks=[dict(m) for m in marks])


def commission(db, fid):
    team = db.execute(text("""
        SELECT c.quorum, c.minimum, c.route, c.submission_version, a.user_id AS chair, c.chair_authority_id AS grant_id
        FROM form_commissions c JOIN chair_authority_events a ON a.id=c.chair_authority_id
        WHERE c.form_id=:fid AND c.submission_version=coalesce((
            SELECT max(version) FROM form_submissions WHERE form_id=:fid
        ), 0)
    """), {"fid": fid}).mappings().first()
    if not team:
        raise HTTPException(409, "Не подтверждён состав комиссии")
    members = db.execute(text("""
        SELECT e.user_id, f.status, r.version, r.opinion, r.recorded_at,
               u.status = 'active' AND roles.code = 'expert' AS eligible
        FROM form_assignments f JOIN experts e ON e.id=f.expert_id
        LEFT JOIN users u ON u.id=e.user_id LEFT JOIN roles ON roles.id=u.role_id
        LEFT JOIN opinion_records r ON r.assignment_id=f.id AND r.form_id=f.form_id
             AND r.actor_id=e.user_id AND r.confirmed
        WHERE f.form_id=:fid AND f.status IN ('completed','active') AND f.submission_version=:version
        ORDER BY f.id
    """), {"fid": fid, "version": team.submission_version}).mappings().all()
    ids = {m.user_id for m in members}
    if (len(ids) != len(members) or team.chair not in ids or len(ids) < max(team.minimum, team.quorum)
            or any(not m.eligible or m.status != "completed" or not m.opinion for m in members)):
        raise HTTPException(409, "Нужны подтверждения всех действующих членов комиссии")
    decisions = {m.opinion["decision"] for m in members}
    restrictions = {tuple(sorted(set(m.opinion["wording"]) - {"А", "Б"})) for m in members}
    if "Ж" in decisions:
        raise HTTPException(409, "Запросите недостающие сведения до регистрации ЭЗ")
    if len(decisions) != 1 or len(restrictions) != 1 or any("Д" in r for r in restrictions):
        raise HTTPException(409, "Нужна дополнительная экспертиза. Регистрация остановлена")
    result = DECISIONS.get(next(iter(decisions)))
    if not result:
        raise HTTPException(409, "Проверьте решение комиссии")
    return dict(team, result=result, members=[
        dict(user_id=m.user_id, version=m.version, at=m.recorded_at.isoformat(), **m.opinion) for m in members
    ])


def lock_form(db, fid):
    form = db.query(Form).filter_by(id=fid).with_for_update(of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    return form


@router.post("/secretary/forms/{fid}/registration")
def register(fid: int, data: Registration, db: Session = Depends(get_db),
             user: User = Depends(require_role("IECC_secretary"))):
    form = lock_form(db, fid)
    number = " ".join(data.number.split())
    if not number or data.registered_on > date.today():
        raise HTTPException(422, "Проверьте номер и дату регистрации")
    existing = current_edition(db, fid)
    if existing:
        if (existing["version"], existing["number"], existing["registered_on"]) == (
                data.version, number, data.registered_on):
            return existing
        raise HTTPException(409, "Заключение уже зарегистрировано")
    draft = db.query(FinalConclusion).filter_by(form_id=fid).order_by(FinalConclusion.version.desc()).first()
    if (form.status != FormStatus.AWAITING_APPROVEMENT or not draft or draft.status != "draft"
            or draft.version != data.version or not (draft.content or "").strip()):
        raise HTTPException(409, "Откройте последнюю версию черновика")
    document = dict(commission(db, fid), title=form.title, content=draft.content)
    inserted = db.execute(text("""
        INSERT INTO registered_conclusions(form_id, version, number, registered_on, registered_by, document)
        VALUES (:fid,:v,:number,:day,:uid,CAST(:body AS jsonb)) ON CONFLICT DO NOTHING RETURNING version
    """), dict(fid=fid, v=draft.version, number=number, day=data.registered_on, uid=user.id,
               body=json.dumps(document))).scalar()
    if not inserted:
        raise HTTPException(409, "Номер уже зарегистрирован")
    draft.status = "submitted"
    db.add(FormEvent(form_id=fid, actor_id=user.id, action="conclusion_registered",
                     comment=f"ЭЗ №{number}, версия {draft.version}"))
    db.commit()
    return current_edition(db, fid)


def member_ids(edition):
    return {m["user_id"] for m in edition["document"]["members"]}


def previous_opinions(db: Session, form_id: int, actor_id: int | None = None):
    rows = db.execute(text("""
        SELECT a.submission_version, o.version, o.recorded_at, o.opinion
        FROM form_assignments a JOIN opinion_records o ON o.assignment_id=a.id AND o.form_id=a.form_id
        WHERE a.form_id=:fid AND a.status='replaced' AND o.confirmed
        AND (CAST(:actor AS bigint) IS NULL OR o.actor_id=:actor)
        ORDER BY a.submission_version DESC, a.id
    """), dict(fid=form_id, actor=actor_id)).mappings()
    return [dict(row) for row in rows]


@router.get("/expert/conclusions")
def inbox(db: Session = Depends(get_db), user: User = Depends(require_role("expert"))):
    ids = db.execute(text("""
        SELECT DISTINCT c.form_id FROM registered_conclusions c
        JOIN forms f ON f.id=c.form_id
        JOIN opinion_records r ON r.form_id=c.form_id AND r.confirmed
        WHERE r.actor_id=:uid AND f.status='awaiting_approvement'
    """), {"uid": user.id}).scalars().all()
    result = []
    for fid in ids:
        edition = current_edition(db, fid)
        if edition and user.id in member_ids(edition):
            previous = []
            if edition["document"]["chair"] == user.id:
                previous = previous_opinions(db, fid)
            result.append(dict(edition, form_id=fid, viewer=user.id, previous_opinions=previous))
    return result


@router.post("/expert/conclusions/{fid}")
def act(fid: int, data: Action, db: Session = Depends(get_db), user: User = Depends(require_role("expert"))):
    form = lock_form(db, fid)
    edition = current_edition(db, fid)
    if not edition or user.id not in member_ids(edition):
        raise HTTPException(404, "Заключение не найдено")
    if edition["version"] != data.version:
        raise HTTPException(409, "Версия ЭЗ изменилась")
    approve = data.action == "approve"
    doc = edition["document"]
    if approve and doc["chair"] != user.id:
        raise HTTPException(403, "Только назначенный председатель может утвердить ЭЗ")
    reason = data.reason.strip()
    if data.action == "disagree" and not reason:
        raise HTTPException(422, "Укажите причину несогласия")
    marks = edition["marks"]
    for mark in marks:
        if mark["actor_id"] == user.id and (mark["action"] == "approve") == approve:
            if mark["action"] == data.action and mark["reason"] == reason:
                return edition
            raise HTTPException(409, "Решение уже зафиксировано")
    if form.status != FormStatus.AWAITING_APPROVEMENT or any(m["action"] == "disagree" for m in marks):
        raise HTTPException(409, "Подтверждение остановлено")
    # Admin role changes and chair revocations lock these same account rows.
    db.query(User).filter(User.id.in_(member_ids(edition))).order_by(User.id).with_for_update(read=True).all()
    current = commission(db, fid)
    if "submission_version" not in doc:  # pre-cycle registered editions
        current.pop("submission_version")
    if any(doc[k] != v for k, v in current.items()):
        raise HTTPException(409, "Состав комиссии или мнения изменились")
    if approve:
        grant = db.execute(text("""
            SELECT id, enabled FROM chair_authority_events WHERE user_id=:uid ORDER BY id DESC LIMIT 1
        """), {"uid": user.id}).first()
        if not grant or not grant.enabled or grant.id != doc["grant_id"]:
            raise HTTPException(403, "Полномочие председателя изменилось")
        if {m["actor_id"] for m in marks if m["action"] == "agree"} != member_ids(edition):
            raise HTTPException(409, "Нужны подтверждения всех членов комиссии")
        final = db.query(FinalConclusion).filter_by(form_id=fid, version=data.version, status="submitted").first()
        if not final or final.content != doc["content"]:
            raise HTTPException(409, "Текст зарегистрированного заключения изменился")
        final.status = "confirmed"
        final.confirmed_at = datetime.now(timezone.utc)
        final.confirmed_by = user.id
        form.status = FormStatus.APPROVED
        form.updated_at = final.confirmed_at
    db.execute(text("""
        INSERT INTO conclusion_confirmations(form_id,version,actor_id,actor_name,action,reason)
        VALUES (:fid,:v,:uid,:name,:action,:reason)
    """), dict(fid=fid, v=data.version, uid=user.id, name=user.full_name, action=data.action, reason=reason))
    db.add(FormEvent(form_id=fid, actor_id=user.id, action="conclusion_" + data.action,
                     from_status=FormStatus.AWAITING_APPROVEMENT.value, to_status=form.status.value,
                     comment=f"ЭЗ №{edition['number']}, версия {data.version}"))
    db.commit()
    return current_edition(db, fid)


def approved_copy(db, form):
    if form.status not in (FormStatus.APPROVED, FormStatus.ARCHIVED):
        return None
    edition = current_edition(db, form.id)
    if not edition:
        return None
    approval = next((m for m in edition["marks"] if m["action"] == "approve"), None)
    if not approval:
        return None
    doc = edition["document"]
    lines = [f"Экспертное заключение №{edition['number']} от {edition['registered_on']}",
             f"Заявка №{form.id} · Версия {edition['version']}", doc["title"] or "",
             "Решение комиссии: " + doc["result"]]
    clauses = sorted({f"{code} — {label}" for member in doc["members"]
                      for code, label in member["wording"].items()})
    lines.extend([*clauses, doc["content"], "Подтвердили в системе:"])
    for mark in edition["marks"]:
        action = "Утверждение" if mark["action"] == "approve" else "Согласие"
        lines.append(f"{action} · {mark['actor_name']} · {mark['recorded_at'].isoformat()}")
    lines.append("Подтверждение в аккаунте не заменяет юридически значимую электронную подпись.")
    return dict(id=form.id, version=edition["version"], content="\n".join(lines), status="confirmed",
                confirmed_by=approval["actor_name"], confirmed_at=approval["recorded_at"],
                created_at=edition["registered_at"])


@router.get("/forms/{fid}/conclusion/{version}/{fmt}")
def download(fid: int, version: int, fmt: Literal["pdf", "docx"], db: Session = Depends(get_db),
             user: User = Depends(require_role("author"))):
    from fastapi import Response
    from app.conclusion_files import render

    form = db.query(Form).filter_by(id=fid, author_id=user.id).first()
    copy = approved_copy(db, form) if form else None
    if not copy or copy["version"] != version:
        raise HTTPException(404, "Утверждённое заключение не найдено")
    content, mime = render(copy["content"], fmt)
    return Response(content, media_type=mime, headers={"Cache-Control": "no-store",
                    "Content-Disposition": f'attachment; filename="conclusion-{fid}-v{version}.{fmt}"'})
