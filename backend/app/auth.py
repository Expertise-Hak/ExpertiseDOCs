import os
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from app.database import get_db
from app.tables import AuthSession, User, UserStatus

SECRET_KEY = os.getenv("SECRET_KEY")
ALGORITHM = "HS256"
ACCESS_EXPIRE_MINUTES = 15
REFRESH_EXPIRE_DAYS = 7

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
bearer = HTTPBearer(auto_error=False)


def security(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> HTTPAuthorizationCredentials:
    if credentials is None:
        raise HTTPException(403, "Требуется авторизация")
    return credentials

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)

def generate_token(data: dict, expire_delta: timedelta, token_type: str) -> str:
    payload= data.copy()
    payload.update({"exp": datetime.now(timezone.utc) + expire_delta, "type": token_type})
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

def session_tokens(user: User, session: AuthSession, now: datetime) -> dict:
    remaining = session.expires_at - now
    payload = {"sub": str(user.id), "sid": session.id, "role": user.role.code}
    return {
        "access_token": generate_token(payload, min(timedelta(minutes=ACCESS_EXPIRE_MINUTES), remaining), "access"),
        "refresh_token": generate_token({**payload, "jti": session.refresh_id}, remaining, "refresh"),
        "token_type": "bearer",
    }


def start_session(db: Session, user: User, now: datetime) -> dict:
    db.query(AuthSession).filter(AuthSession.user_id == user.id, AuthSession.expires_at <= now).delete()
    session = AuthSession(id=str(uuid4()), user_id=user.id, refresh_id=str(uuid4()),
                          expires_at=now + timedelta(days=REFRESH_EXPIRE_DAYS))
    db.add(session)
    return session_tokens(user, session, now)


def read_session_token(token: str, expected_type: str) -> tuple[dict, int]:
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM],
                             options={"require": ["exp", "sub", "sid", "type"]})
        if payload["type"] != expected_type or not isinstance(payload["sid"], str):
            raise ValueError("Invalid token kind")
        return payload, int(payload["sub"])
    except (jwt.PyJWTError, ValueError, TypeError):
        raise HTTPException(401, "Токен недействителен") from None


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db),
) -> User:
    payload, user_id = read_session_token(credentials.credentials, "access")
    session = db.query(AuthSession).filter(
        AuthSession.id == payload["sid"], AuthSession.user_id == user_id,
        AuthSession.expires_at > datetime.now(timezone.utc),
    ).first()
    if session is None:
        raise HTTPException(401, "Сессия истекла или завершена")

    user = db.query(User).filter(User.id == user_id).first()

    if not user:
        raise HTTPException(
            status_code=401,
            detail="Пользователь не найден"
        )

    if user.status == UserStatus.BLOCKED:
        raise HTTPException(
            status_code=403,
            detail="Доступ заблокирован"
        )

    if not user.role:
        raise HTTPException(
            status_code=403,
            detail="NO_ROLE"
        )

    return user


def require_role(required_role: str):
    def role_checker(
        current_user: User = Depends(get_current_user)
    ) -> User:

        if current_user.role.code != required_role:
            raise HTTPException(
                status_code=403,
                detail="Доступ запрещен"
            )

        return current_user

    return role_checker
