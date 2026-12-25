import secrets
import sys

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError

from app.auth import hash_password
from app.database import session
from app.schemes import UserRegister
from app.tables import Role, User, UserStatus


def main() -> int:
    try:
        full_name = input("ФИО администратора: ").strip()
        email = input("Email администратора: ").strip()
        account = UserRegister(
            full_name=full_name,
            email=email,
            password=secrets.token_urlsafe(24),
        )
    except (EOFError, KeyboardInterrupt):
        print("\nСоздание аккаунта отменено.", file=sys.stderr)
        return 1
    except ValidationError:
        print("Укажите ФИО от 2 до 255 символов и корректный email.", file=sys.stderr)
        return 1

    try:
        with session.begin() as db:
            role_id = db.scalar(select(Role.id).where(Role.code == "admin"))
            if role_id is None:
                print("Роль admin не найдена. Проверьте миграции базы данных.", file=sys.stderr)
                return 1

            statement = insert(User).values(
                full_name=account.full_name,
                email=account.email,
                password_hash=hash_password(account.password),
                role_id=role_id,
                status=UserStatus.ACTIVE,
            )
            user_id = db.scalar(
                statement.on_conflict_do_nothing(index_elements=[User.email]).returning(User.id)
            )
    except SQLAlchemyError:
        print("Не удалось создать аккаунт. Проверьте подключение и схему базы данных.", file=sys.stderr)
        return 1

    if user_id is None:
        print("Аккаунт с таким email уже существует.", file=sys.stderr)
        return 1

    print(f"Администратор создан ({account.email}).")
    print(f"Пароль: {account.password}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
