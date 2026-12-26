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
from app.dependencies.permissions import secretary_visible_forms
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


class RegistryAction(BaseModel):
    version: int = Field(strict=True, gt=0)
    action: Literal["scan", "manual", "failed", "archive"]


REGISTRY_ACTIONS = {
    "scan": ("conclusion_scan", "Передача скана подтверждена"),
    "manual": ("conclusion_manual", "Оригинал выдан лично"),
    "failed": ("conclusion_failed", "Ошибка отправки скана"),
    "archive": ("conclusion_archive", "Передано в архив"),
}


def current_edition(db, fid):
    row = db.execute(text("""
        SELECT version, number, registered_on, registered_at, document
        FROM registered_conclusions WHERE form_id=:fid
          AND NOT EXISTS (SELECT 1 FROM final_conclusions fc
              WHERE fc.form_id=:fid AND fc.version=registered_conclusions.version AND fc.status='rejected')
        ORDER BY version DESC LIMIT 1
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


def proposal(db, form):
    """Propose editable text with the same checks as registration."""
    if form.status != FormStatus.AWAITING_APPROVEMENT or current_edition(db, form.id):
        return None
    try:
        review = commission(db, form.id)
    except HTTPException as error:
        if error.status_code != 409:
            raise
        return {"issue": error.detail}
    clauses = sorted({f"{code} — {label}" for member in review["members"]
                      for code, label in member["wording"].items()})
    lines = [f"Комиссия рассмотрела материал «{form.title}».", *clauses]
    external = db.execute(text("""
        SELECT note FROM external_review_events WHERE form_id=:fid AND submission_version=:version
        AND stage='result' ORDER BY id DESC LIMIT 1
    """), dict(fid=form.id, version=review["submission_version"])).scalar()
    if external:
        lines.append("Результат внешней экспертизы — " + external)
    lines.append("Единое решение комиссии — " + review["result"] + ".")
    return {"text": "\n".join(lines)}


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
    document = dict(commission(db, fid), title=form.title, content=draft.content, format_version=2)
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
        WHERE a.form_id=:fid AND a.status IN ('replaced', 'cancelled') AND o.confirmed
        AND (CAST(:actor AS bigint) IS NULL OR o.actor_id=:actor)
        ORDER BY a.submission_version DESC, a.id
    """), dict(fid=form_id, actor=actor_id)).mappings()
    return [dict(row) for row in rows]


def chair_commission_rows(db: Session, user_id: int):
    return db.execute(text("""
        SELECT f.id AS form_id, f.title, f.status::text AS status, c.route, c.minimum,
               c.quorum, c.submission_version, authority.user_id AS chair_id,
               authority.id AS grant_id
        FROM form_commissions c
        JOIN forms f ON f.id=c.form_id
        JOIN chair_authority_events authority ON authority.id=c.chair_authority_id
        JOIN LATERAL (
            SELECT id, enabled FROM chair_authority_events
            WHERE user_id=authority.user_id ORDER BY id DESC LIMIT 1
        ) current_authority ON true
        WHERE authority.user_id=:uid AND authority.enabled AND current_authority.enabled
          AND current_authority.id=authority.id
          AND f.deleted_at IS NULL
          AND f.status IN ('under_review', 'awaiting_approvement')
          AND c.submission_version=coalesce((
              SELECT max(version) FROM form_submissions WHERE form_id=f.id
          ), 0)
        ORDER BY f.updated_at DESC, f.id DESC
    """), {"uid": user_id}).mappings().all()


def chair_commission_detail(db: Session, row):
    members = db.execute(text("""
        SELECT e.id AS expert_id, e.user_id, u.full_name, a.status::text AS status,
               o.version AS opinion_version, o.recorded_at, o.opinion
        FROM form_assignments a
        JOIN experts e ON e.id=a.expert_id
        JOIN users u ON u.id=e.user_id
        LEFT JOIN LATERAL (
            SELECT version, recorded_at, opinion FROM opinion_records
            WHERE assignment_id=a.id AND form_id=a.form_id AND confirmed
            ORDER BY version DESC LIMIT 1
        ) o ON true
        WHERE a.form_id=:fid AND a.submission_version=:version
          AND a.status IN ('active', 'completed')
        ORDER BY u.full_name, e.id
    """), {"fid": row["form_id"], "version": row["submission_version"]}).mappings().all()

    unique_members = {member["user_id"]: member for member in members}
    signed = {member["user_id"]: member for member in members if member["opinion"] is not None}
    decisions = {member["opinion"].get("decision") for member in signed.values()}
    restrictions = {
        tuple(sorted(set(member["opinion"].get("wording", {})) - {"А", "Б"}))
        for member in signed.values()
    }
    unresolved = (
        len(decisions) > 1 or len(restrictions) > 1
        or any(set(member["opinion"].get("wording", {})).intersection({"Д", "Ж"})
               for member in signed.values())
    )
    duplicate_members = len(unique_members) != len(members)
    quorum_met = len(signed) >= row["quorum"]
    minimum_met = len(unique_members) >= row["minimum"]
    all_opinions_submitted = bool(unique_members) and len(signed) == len(unique_members) and not duplicate_members
    edition = current_edition(db, row["form_id"])
    marks = edition["marks"] if edition else []
    agreements = {mark["actor_id"] for mark in marks if mark["action"] == "agree"}
    disagreements = [mark for mark in marks if mark["action"] == "disagree"]
    issue = None
    if duplicate_members:
        issue = "В составе комиссии обнаружены повторяющиеся эксперты"
    elif not minimum_met:
        issue = f"Недостаточный состав комиссии: {len(unique_members)} из {row['minimum']}"
    elif not quorum_met:
        issue = f"Недостаточно подписанных мнений для кворума: {len(signed)} из {row['quorum']}"
    elif not all_opinions_submitted:
        issue = "Ожидаются подписанные мнения всех назначенных экспертов"
    elif unresolved:
        issue = "Есть нерешённые разногласия или требуется дополнительная экспертиза"
    elif disagreements:
        issue = "Есть несогласие с итоговым заключением"
    elif not edition:
        issue = "Итоговое заключение ещё не зарегистрировано секретарём"
    elif agreements != {member["user_id"] for member in members}:
        issue = "Ожидаются подтверждения членов комиссии"

    external = db.execute(text("""
        SELECT stage, note, recipient, reference, created_at
        FROM external_review_events
        WHERE form_id=:fid AND submission_version=:version
        ORDER BY id DESC LIMIT 1
    """), {"fid": row["form_id"], "version": row["submission_version"]}).mappings().first()
    can_approve = bool(
        row["status"] == FormStatus.AWAITING_APPROVEMENT.value and edition and not issue
    )
    return {
        "form_id": row["form_id"],
        "title": row["title"],
        "status": row["status"],
        "route": row["route"],
        "submission_version": row["submission_version"],
        "chair_id": row["chair_id"],
        "minimum": row["minimum"],
        "quorum": row["quorum"],
        "assigned_count": len(unique_members),
        "signed_opinions": len(signed),
        "minimum_met": minimum_met,
        "quorum_met": quorum_met,
        "all_opinions_submitted": all_opinions_submitted,
        "unresolved_disagreements": unresolved or bool(disagreements),
        "decisions": sorted(item for item in decisions if item),
        "agreements": len(agreements),
        "disagreements": len(disagreements),
        "external_review": dict(external) if external else None,
        "can_approve": can_approve,
        "issue": issue,
        "members": [
            {
                "expert_id": member["expert_id"],
                "user_id": member["user_id"],
                "full_name": member["full_name"],
                "status": member["status"],
                "opinion_version": member["opinion_version"],
                "recorded_at": member["recorded_at"],
                "opinion": member["opinion"],
                "signed": member["opinion"] is not None,
            }
            for member in members
        ],
        "conclusion": edition,
    }


@router.get("/expert/chair-commissions")
def chair_commissions(db: Session = Depends(get_db), user: User = Depends(require_role("expert"))):
    return [chair_commission_detail(db, row) for row in chair_commission_rows(db, user.id)]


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
    # Keep every agreed clause in the signed copy even if the secretary edited
    # the generated draft, without printing intact clauses twice.
    written = set(doc["content"].splitlines()) if doc.get("format_version") == 2 else set()
    lines.extend([*(line for line in clauses if line not in written), doc["content"], "Подтвердили в системе:"])
    for mark in edition["marks"]:
        action = "Утверждение" if mark["action"] == "approve" else "Согласие"
        lines.append(f"{action} · {mark['actor_name']} · {mark['recorded_at'].isoformat()}")
    lines.append("Подтверждение в аккаунте не заменяет юридически значимую электронную подпись.")
    return dict(id=form.id, version=edition["version"], content="\n".join(lines), status="confirmed",
                confirmed_by=approval["actor_name"], confirmed_at=approval["recorded_at"],
                created_at=edition["registered_at"])


@router.get("/secretary/registry")
def registry(db: Session = Depends(get_db), user: User = Depends(require_role("IECC_secretary"))):
    # The approval mark identifies the final edition. An author's withdrawal
    # also uses the archived status, but never creates a registry entry.
    rows = db.execute(text("""
        SELECT c.form_id, c.version, c.number, c.registered_on, c.document->>'title' AS title,
               c.document->>'result' AS result, u.full_name AS author, f.status,
               a.actor_name AS chair, a.recorded_at AS approved_at,
               (SELECT array_agg(v.actor_name ORDER BY v.recorded_at, v.actor_id)
                FROM conclusion_confirmations v WHERE v.form_id=c.form_id
                AND v.version=c.version AND v.action='agree') AS signatures,
               d.action AS delivery, d.created_at AS delivery_at, ar.created_at AS archived_at,
               ar.created_at + interval '3 years' AS retain_until
        FROM registered_conclusions c
        JOIN forms f ON f.id=c.form_id
        JOIN users u ON u.id=f.author_id
        JOIN conclusion_confirmations a ON a.form_id=c.form_id AND a.version=c.version AND a.action='approve'
        LEFT JOIN LATERAL (
            SELECT action, created_at FROM form_events WHERE form_id=c.form_id
            AND action IN ('conclusion_scan','conclusion_manual','conclusion_failed')
            ORDER BY id DESC LIMIT 1
        ) d ON true
        LEFT JOIN form_events ar ON ar.form_id=c.form_id AND ar.action='conclusion_archive'
        WHERE f.status IN ('approved','archived') AND f.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM form_events WHERE form_id=f.id AND action='withdrawn')
        ORDER BY a.recorded_at DESC, c.form_id DESC
    """)).mappings()
    return [dict(row) for row in rows]


@router.post("/secretary/forms/{fid}/registry")
def record_registry_action(fid: int, data: RegistryAction, db: Session = Depends(get_db),
                           user: User = Depends(require_role("IECC_secretary"))):
    form = secretary_visible_forms(db.query(Form)).filter_by(id=fid, deleted_at=None).with_for_update(of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    copy = approved_copy(db, form)
    if not copy or data.version != copy["version"]:
        raise HTTPException(409, "Выберите утверждённую версию заключения")
    action, label = REGISTRY_ACTIONS[data.action]
    previous = db.query(FormEvent).filter(
        FormEvent.form_id == fid,
        FormEvent.action.in_([code for code, _ in REGISTRY_ACTIONS.values()]),
    ).order_by(FormEvent.id.desc()).all()
    if data.action != "archive" and any(
        entry.action != action and entry.action in ("conclusion_scan", "conclusion_manual") for entry in previous
    ):
        raise HTTPException(409, "Выдача этой версии уже подтверждена")
    if any(entry.action == action for entry in previous):
        return {"action": action, "status": form.status.value}
    before = form.status
    if data.action == "archive":
        form.status = FormStatus.ARCHIVED
        form.is_critical = False
    now = datetime.now(timezone.utc)
    form.updated_at = now
    db.add(FormEvent(form_id=fid, actor_id=user.id, action=action, created_at=now,
                     from_status=before.value, to_status=form.status.value,
                     comment=f"{label} · ЭЗ v{data.version}"))
    db.commit()
    return {"action": action, "status": form.status.value}


def render_copy(db, form, version, fmt):
    from fastapi import Response
    from app.conclusion_files import render

    copy = approved_copy(db, form) if form else None
    if not copy or copy["version"] != version:
        raise HTTPException(404, "Утверждённое заключение не найдено")
    content, mime = render(copy["content"], fmt)
    return Response(content, media_type=mime, headers={"Cache-Control": "no-store",
                    "Content-Disposition": f'attachment; filename="conclusion-{form.id}-v{version}.{fmt}"'})


@router.get("/forms/{fid}/conclusion/{version}/{fmt}")
def download(fid: int, version: int, fmt: Literal["pdf", "docx"], db: Session = Depends(get_db),
             user: User = Depends(require_role("author"))):
    form = db.query(Form).filter_by(id=fid, author_id=user.id, deleted_at=None).first()
    return render_copy(db, form, version, fmt)


@router.get("/secretary/forms/{fid}/conclusion/{version}/{fmt}")
def secretary_download(fid: int, version: int, fmt: Literal["pdf", "docx"], db: Session = Depends(get_db),
                       user: User = Depends(require_role("IECC_secretary"))):
    form = secretary_visible_forms(db.query(Form)).filter_by(id=fid, deleted_at=None).first()
    return render_copy(db, form, version, fmt)
