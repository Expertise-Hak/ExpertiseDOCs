"""Initial abbreviated checklist. Preserve edited or disabled directory entries."""
from contextlib import asynccontextmanager

from sqlalchemy.dialects.postgresql import insert

from app.database import session
from app.tables import ReviewOption


CLAUSES = {
    "А": "Государственной тайны нет. Материалы не подлежат засекречиванию.",
    "Б": "Сведений из списков контролируемых товаров и технологий нет. Лицензия ФСТЭК не требуется.",
    "В": "Есть государственная, служебная или коммерческая тайна. Публикация запрещена.",
    "Г": "Есть контролируемые сведения. Нужна лицензия ФСТЭК или разрешение Комиссии по экспортному контролю.",
    "Д": "Нужна дополнительная экспертиза во внешней организации или во ФСТЭК России.",
    "Е": "Возможен объект интеллектуальной собственности. Нужна предварительная патентная заявка.",
    "Ж": "Недостаточно сведений. Необходимы дополнительные сведения или возврат автору.",
}


def ensure_options(db):
    existing = {code for code, in db.query(ReviewOption.code).all()}
    missing = [{"code": code, "label": label, "sort_order": position}
               for position, (code, label) in enumerate(CLAUSES.items(), 1) if code not in existing]
    if missing:
        db.execute(insert(ReviewOption).values(missing).on_conflict_do_nothing(index_elements=["code"]))


@asynccontextmanager
async def lifespan(app):
    with session.begin() as db:
        ensure_options(db)
    yield


def confirmation_error(codes, data):
    if not data.confirmed:
        return "Подтвердите мнение в своём аккаунте"
    if not (data.reason or "").strip():
        return "Обоснуйте решение"
    if "Ж" in codes and not data.missing.strip():
        return "Перечислите недостающие сведения"
    if not codes or not codes.issubset(CLAUSES):
        return "Проверьте формулировки А–Ж"
    if ({"А", "В"} <= codes or {"Б", "Г"} <= codes or
            ("Ж" in codes and codes.intersection("ВГДЕ"))):
        return "Сочетание требует согласования. Можно сохранить черновик"
    if data.decision == "А":
        if codes - {"А", "Б"}:
            return "Нельзя разрешить публикацию без учёта ограничений"
    elif data.decision not in codes or data.decision not in {"В", "Г", "Д", "Е", "Ж"}:
        return "Решение должно соответствовать выбранным пунктам"
    for required in ("В", "Ж", "Д"):
        if required in codes:
            if data.decision != required:
                return "Проверьте решение с учётом пункта " + required
            break
    return None
