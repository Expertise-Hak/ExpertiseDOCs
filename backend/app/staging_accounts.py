"""Explicit staging-only provisioning. Never invoked by API startup or migrations."""
import json
import os
import re
import secrets
import sys

from sqlalchemy import func, text

from app.auth import hash_password, verify_password
from app.database import session
from app.tables import AuthSession, Expert, Field, Role, User, UserStatus


PROFILES = {
    "author": ("author", "Тест Автор Первый"),
    "other": ("author", "Тест Автор Второй"),
    "secretary": ("IECC_secretary", "Тест Секретарь"),
    "admin": ("admin", "Тест Администратор"),
    "chair": ("expert", "Тест Председатель"),
    "expert1": ("expert", "Тест Эксперт Первый"),
    "expert2": ("expert", "Тест Эксперт Второй"),
    "reserve": ("expert", "Тест Эксперт Запасной"),
}
FIELDS = {"robotics": "Математическая робототехника", "ai": "Искусственный интеллект"}


def generate():
    batch = secrets.token_hex(6)
    return {key: {"email": f"stage-{batch}-{key}@example.com", "password": secrets.token_urlsafe(32)}
            for key in PROFILES}


def provision(db, accounts, disable=False):
    if accounts.keys() != PROFILES.keys():
        raise ValueError
    batch = accounts["admin"]["email"].split("-")[1]
    if not re.fullmatch("[a-f0-9]{12}", batch):
        raise ValueError
    db.execute(text("SELECT pg_advisory_xact_lock(691734280518)"))
    users = {}
    for key, (role, name) in PROFILES.items():
        email, password = accounts[key]["email"], accounts[key]["password"]
        if email != f"stage-{batch}-{key}@example.com" or not re.fullmatch(r"[A-Za-z0-9_-]{43}", password):
            raise ValueError
        found = db.query(User).filter(func.lower(User.email) == email).with_for_update().one_or_none()
        if found:
            if not verify_password(password, found.password_hash):
                raise ValueError
            users[key] = found
    if users and len(users) != len(PROFILES):
        raise ValueError
    if disable:
        if not users:
            raise ValueError
        ids = [row.id for row in users.values()]
        db.query(AuthSession).filter(AuthSession.user_id.in_(ids)).delete(synchronize_session=False)
        for row in users.values():
            row.status = UserStatus.BLOCKED
            db.execute(text("""
                INSERT INTO chair_authority_events(user_id,actor_id,enabled)
                SELECT :uid,:admin,false WHERE (SELECT enabled FROM chair_authority_events
                      WHERE user_id=:uid ORDER BY id DESC LIMIT 1)
            """), dict(uid=row.id, admin=users["admin"].id))
        return "Тестовые учётные записи заблокированы. Сессии отозваны."
    if users:
        return "Набор уже существует. Пароли, роли и блокировки оставлены без изменений."
    roles = {row.code: row.id for row in db.query(Role)}
    fields = []
    for code, label in FIELDS.items():
        field = db.query(Field).filter(func.lower(Field.name) == label.lower()).one_or_none()
        if not field:
            field = Field(code="stage-" + code, name=label)
            db.add(field)
            db.flush()
        if not field.is_active:
            raise ValueError
        fields.append(field.id)
    for key, (role, name) in PROFILES.items():
        row = User(full_name=name, role_id=roles[role], email=accounts[key]["email"],
                   password_hash=hash_password(accounts[key]["password"]))
        db.add(row)
        db.flush()
        users[key] = row
        if role == "expert":
            db.add(Expert(user_id=row.id, full_name=name, fields=fields,
                          work_position="Эксперт", subdivision="Тестовая комиссия"))
    db.flush()
    db.execute(text("""
        INSERT INTO chair_authority_events(user_id,actor_id,enabled) VALUES (:chair,:admin,true)
    """), dict(chair=users["chair"].id, admin=users["admin"].id))
    return "Создано 8 учётных записей staging."


def main():
    if os.environ.get("TEST_ACCOUNT_DOMAIN") != "dev.myfavteam.ru" or len(sys.argv) != 2:
        return 2
    mode = sys.argv[1]
    if mode == "generate" and not sys.stdout.isatty():
        json.dump(generate(), sys.stdout, ensure_ascii=False, indent=2)
        return 0
    if mode not in {"create", "disable"} or sys.stdin.isatty():
        return 2
    try:
        accounts = json.load(sys.stdin)
        with session.begin() as db:
            result = provision(db, accounts, disable=mode == "disable")
    except Exception:
        print("Операция отменена. Проверьте файл, совпадение аккаунтов и справочник направлений.", file=sys.stderr)
        return 1
    print(result)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
