from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StrictBool, model_validator
from sqlalchemy.orm import Session

from app.auth import require_role
from app.database import get_db
from app.tables import Expert, ExpertStatus, Field as Direction, User


router = APIRouter(tags=["Expert"])


class Availability(BaseModel):
    availability: Literal["ready", "busy", "business_trip", "vacation", "unavailable"] = Field(
        description="Личная доступность для новых назначений. Действующие назначения сохраняются.")
    accepts_urgent: StrictBool = Field(description="Приоритет на заявки с критическим сроком.")
    reserve_only: StrictBool = Field(description="Показывать ниже остальных подходящих экспертов.")

    @model_validator(mode="after")
    def compatible_options(self):
        if self.accepts_urgent and self.reserve_only:
            raise ValueError("Выберите срочные заявки или резерв")
        if self.availability != "ready" and (self.accepts_urgent or self.reserve_only):
            raise ValueError("Дополнительные отметки доступны, когда эксперт принимает заявки")
        return self


class ExpertProfile(Availability):
    directions: list[str] = Field(description="Активные направления, назначенные администратором.")
    can_be_assigned: bool = Field(description="Личный статус и настройки администратора позволяют новое назначение.")


def administrative_absence(expert: Expert, today: date) -> bool:
    return expert.status != ExpertStatus.AVAILABLE or bool(
        expert.absence_from and expert.absence_from <= today and
        (expert.absence_to is None or today <= expert.absence_to)
    )


def available_for_assignment(expert: Expert, today: date) -> bool:
    return expert.availability == "ready" and not administrative_absence(expert, today)


def ranking_key(candidate: dict, urgent: bool):
    return (
        candidate["reserve_only"],
        not (urgent and candidate["accepts_urgent"]),
        not candidate["substitute"],
        candidate["load"],
        candidate["name"].casefold(),
        candidate["id"],
    )


def own_profile(db: Session, user_id: int, *, lock: bool = False):
    query = db.query(Expert).filter_by(user_id=user_id)
    expert = (query.with_for_update(of=Expert) if lock else query).first()
    if not expert:
        raise HTTPException(404, "Попросите администратора создать профиль эксперта")
    return expert


def describe(db: Session, expert: Expert):
    directions = db.query(Direction.name).filter(
        Direction.id.in_(expert.fields or []), Direction.is_active.is_(True)
    ).order_by(Direction.name).all()
    return ExpertProfile(
        availability=expert.availability, accepts_urgent=expert.accepts_urgent,
        reserve_only=expert.reserve_only, directions=[name for name, in directions],
        can_be_assigned=bool(directions) and available_for_assignment(expert, date.today()),
    )


@router.get("/expert/me/availability", response_model=ExpertProfile)
def profile(db: Session = Depends(get_db), user: User = Depends(require_role("expert"))):
    return describe(db, own_profile(db, user.id))


@router.put("/expert/me/availability", response_model=ExpertProfile)
def update(data: Availability, db: Session = Depends(get_db), user: User = Depends(require_role("expert"))):
    expert = own_profile(db, user.id, lock=True)
    expert.availability = data.availability
    expert.accepts_urgent = data.accepts_urgent
    expert.reserve_only = data.reserve_only
    result = describe(db, expert)
    db.commit()
    return result
