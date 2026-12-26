from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.tables import Form, FormAssignment, Expert, AssignmentStatus, FormStatus, FormEvent

def get_owned_form(db: Session, form_id: int, author_id: int) -> Form:
    form = db.query(Form).filter(Form.id == form_id, Form.author_id == author_id, Form.deleted_at.is_(None)).first()
    if form is None:
        raise HTTPException(404, 'Заявка не найдена')
    return form

def get_expert_assignment(db: Session, user_id: int, assignment_id: int) -> FormAssignment:
    assignment = (db.query(FormAssignment).join(Expert, Expert.id == FormAssignment.expert_id)
        .join(Form, Form.id == FormAssignment.form_id)
        .filter(FormAssignment.id == assignment_id, Expert.user_id == user_id,
                FormAssignment.status == AssignmentStatus.ACTIVE, Form.status == FormStatus.UNDER_REVIEW,
                Form.deleted_at.is_(None)).first())
    if assignment is None:
        raise HTTPException(404, 'Назначенная заявка не найдена')
    return assignment
# A returned form is editable again. Until versions are stored independently,
# the secretary may only see the form after the author resubmits it.
SECRETARY_VISIBLE_STATUSES = (
    FormStatus.SUBMITTED,
    FormStatus.VALUES_CHECK,
    FormStatus.ACCEPTED,
    FormStatus.UNDER_REVIEW,
    FormStatus.EXTERNAL,
    FormStatus.AWAITING_APPROVEMENT,
    FormStatus.APPROVED,
    FormStatus.ARCHIVED,
)


def secretary_visible_forms(query):
    return query.filter(Form.status.in_(SECRETARY_VISIBLE_STATUSES),
                        ~Form.events.any(FormEvent.action == "withdrawn"))


def get_secretary_form(db: Session, form_id: int) -> Form:
    form = secretary_visible_forms(db.query(Form)).filter(Form.id == form_id).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    return form
