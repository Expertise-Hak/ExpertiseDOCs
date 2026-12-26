import pytest

from app.opinions import confirmation_error, ensure_options
from app.schemes import ReviewSave
from app.tables import ReviewOption


@pytest.mark.parametrize("codes,decision,missing,allowed", [
    ("АБ", "А", "", True), ("В", "А", "", False), ("В", "В", "", True),
    ("Г", "А", "", False), ("Е", "А", "", False), ("Д", "А", "", False),
    ("АВ", "В", "", False), ("БГ", "Г", "", False), ("Ж", "Ж", " ", False),
    ("Ж", "Ж", "Уточнить состав", True), ("ДЖ", "Д", "Уточнить состав", False),
])
def test_confirmation_rules(codes, decision, missing, allowed):
    data = ReviewSave(decision=decision, missing=missing, reason="Обоснование", confirmed=True, submit=True)
    assert (confirmation_error(set(codes), data) is None) == allowed


def test_catalog_initialization_preserves_disabled_entries(db):
    option = db.query(ReviewOption).filter_by(code="А").one()
    option.is_active = False
    option.label = "Изменённая формулировка"
    db.flush()
    ensure_options(db)
    db.refresh(option)
    assert not option.is_active and option.label == "Изменённая формулировка"
