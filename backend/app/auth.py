import os
from datetime import datetime, timedelta, timezone
import jwt
from passlib.context import CryptContext
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from app.database import get_db
from app.tables import User, UserStatus

SECRET_KEY = os.getenv("SECRET_KEY")
ALGORITHM = "HS256"
ACCESS_EXPIRE_MINUTES = 15
REFRESH_EXPIRE_DAYS = 7

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer()

def hash_password(password: str) -> str:
    return pwd_context.hash(password)

def verify_password(plain: str, hashed: str) -> bool:
    return pwd_context.verify(plain, hashed)

def generate_token(data: dict, expire_delta: timedelta, token_type: str) -> str:
    payload= data.copy()
    payload.update({"exp": datetime.now(timezone.utc) + expire_delta, "type": token_type})
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

def create_tokens(user_id: int, role: str) -> dict:
    payload = {"sub": str(user_id), "role": role}
    access = generate_token(payload, timedelta(minutes=ACCESS_EXPIRE_MINUTES), "access")
    refresh = generate_token(payload, timedelta(days=REFRESH_EXPIRE_DAYS), "refresh")
    return {"access_token": access, "refresh_token": refresh, "token_type": "bearer"}

def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: Session = Depends(get_db)
) -> User:

    token = credentials.credentials

    try:
        payload = jwt.decode(
            token,
            SECRET_KEY,
            algorithms=[ALGORITHM]
        )

        if payload.get("type") != "access":
            raise HTTPException(
                status_code=401,
                detail="Неверный тип токена"
            )

        user_id = int(payload.get("sub"))

    except (jwt.PyJWTError, ValueError, TypeError):
        raise HTTPException(
            status_code=401,
            detail="Токен недействителен"
        )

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
