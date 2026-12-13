from fastapi import HTTPException
from sqlalchemy.orm import Session
from app.tables import Form, FormAssignment, Expert, AssignmentStatus

def get_owned_form(db: Session, form_id: int, author_id: int) -> Form:
    form = db.query(Form).filter(Form.id == form_id, Form.author_id == author_id).first()
    if form is None:
        raise HTTPException(404, 'Заявка не найдена')
    return form

def get_expert_assignment(db: Session, user_id: int, assignment_id: int) -> FormAssignment:
    assignment = (db.query(FormAssignment).join(Expert, Expert.id == FormAssignment.expert_id)
        .filter(FormAssignment.id == assignment_id, Expert.user_id == user_id, FormAssignment.status == AssignmentStatus.ACTIVE).first())
    if assignment is None:
        raise HTTPException(404, 'Назначенная заявка не найдена')
    return assignment