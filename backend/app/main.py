from datetime import datetime, timezone
import jwt
from fastapi import FastAPI, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.database import get_db
from app.tables import User, Role, UserStatus
from app.schemes import UserRegister, TokenResponse, RefreshRequest, UserOut, RoleUpdate, UserLogin, UserStatusUpdate
from app.auth import (
    hash_password, verify_password, create_tokens,
    get_current_user, require_role, SECRET_KEY, ALGORITHM
)

app = FastAPI(
    title="Auth Service",
    description="REST API сервис авторизации с JWT (Access/Refresh)",
    version="1.0.0"
)


@app.post("/register", response_model=UserOut, status_code=201, tags=["Auth"], summary="Регистрация нового пользователя", description="Пользователю автоматически назначается роль автора", responses={
        201: {
            "description": "Пользователь успешно зарегистрирован"
        },
        409: {
            "description": "Пользователь с такой почтой уже существует"
        },
        500: {
            "description": "Внутренняя ошибка сервера"
        }
    })
def register(
    data: UserRegister,
    db: Session = Depends(get_db)
):
    existing = db.query(User).filter(User.email == data.email).first()
    if existing:
        raise HTTPException(
            status_code=409,
            detail="Пользователь с такой почтой уже существует"
        )

    default_role = db.query(Role).filter(Role.code == "author").first()
    if not default_role:
        raise HTTPException(
            status_code=500,
            detail="Начальная роль не назначена"
        )

    user = User(
        full_name=data.full_name,
        email=data.email,
        password_hash=hash_password(data.password),
        role_id=default_role.id
    )
    try:
        db.add(user)
        db.commit()
        db.refresh(user)
    except Exception:
        db.rollback()
        raise
    return UserOut(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=default_role.code
    )

@app.post("/login", response_model=TokenResponse, tags=["Auth"], summary="Авторизация пользователя", responses={
        201: {
            "description": "Пользователь успешно авторизован"
        },
        401: {
            "description": "Неверная информация"
        },
        403: {
            "description": "Доступ запрещен"
        }
    })
def login(
    data: UserLogin,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(User.email == data.email).first()
    if not user or not verify_password(
        data.password,
        user.password_hash
    ):
        raise HTTPException(
            status_code=401,
            detail="Неверная информация"
        )
    if user.status == UserStatus.BLOCKED:
        raise HTTPException(
            status_code=403,
            detail="Аккаунт заблокирован"
        )
    if not user.role:
        raise HTTPException(
            status_code=403,
            detail="NO_ROLE"
        )

    user.last_login = datetime.now(timezone.utc)
    db.commit()
    return create_tokens(user.id, user.role.code)


@app.post("/refresh", response_model=TokenResponse, tags=["Auth"], summary="Обновление Access-токена", responses={
        201: {
            "description": "Токен успешно обновлен"
        },
        401: {
            "description": "Неверные данные"
        },
        403: {
            "description": "Доступ запрещен"
        }
    })
def refresh_token(data: RefreshRequest, db: Session = Depends(get_db)):
    try:
        payload = jwt.decode(data.refresh_token, SECRET_KEY, algorithms=[ALGORITHM])
        if payload.get("type") != "refresh":
            raise HTTPException(status_code=401, detail="Требуется refresh-токен")
        user_id = int(payload.get("sub"))
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(status_code=401, detail="Недействительный refresh-токен")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=401, detail="Пользователь не найден")
    if user.status == UserStatus.BLOCKED:
        raise HTTPException(
            status_code=403,
            detail="Аккаунт заблокирован"
        )
    if not user.role:
        raise HTTPException(
            status_code=403,
            detail="NO_ROLE"
        )
    return create_tokens(user.id, user.role.code)


@app.get("/me", response_model=UserOut, tags=["Users"], summary="Профиль текущего пользователя")
def get_me(current_user: User = Depends(get_current_user)):
    return UserOut(id=current_user.id, email=current_user.email, role=current_user.role.code)


@app.patch("/admin/users/{user_id}/role", response_model=UserOut, tags=["Admin"], summary="Изменение роли пользователя (для администраторов)", responses={
        201: {
            "description": "Роль успешно изменена"
        },
        404: {
            "description": "Пользователь не найден"
        },
        409: {
            "description": "Указанная роль не существует"
        }
    })
def update_user_role(
        user_id: int,
        data: RoleUpdate,
        db: Session = Depends(get_db),
        admin: User = Depends(require_role("admin"))
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    role = db.query(Role).filter(Role.code == data.role_name).first()
    if not role:
        raise HTTPException(status_code=400, detail="Указанная роль не существует")

    user.role_id = role.id
    db.commit()
    db.refresh(user)
    return UserOut(id=user.id, email=user.email, role=role.code)

@app.patch("/admin/users/{user_id}/status", response_model=UserOut, tags=["Admin"], summary="Блокировка пользователя (для администраторов)", responses={
        201: {
            "description": "Пользователь успешно заблокирован"
        },
        400: {
            "description": "Некорректный статус"
        },
        404: {
            "description": "Пользователь не найден"
        }
    })
def update_user_status(
    user_id: int,
    data: UserStatusUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_role("admin"))
):
    user = db.query(User).filter(
        User.id == user_id
    ).first()
    if not user:
        raise HTTPException(
            status_code=404,
            detail="Пользователь не найден"
        )

    try:
        new_status = UserStatus(data.status)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail="Некорректный статус"
        )
    user.status = new_status

    db.commit()
    db.refresh(user)
    return UserOut(
        id=user.id,
        full_name=user.full_name,
        email=user.email,
        role=user.role.code if user.role else None
    )