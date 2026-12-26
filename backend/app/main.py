import asyncio
import csv
import re
from contextlib import asynccontextmanager, suppress
from io import BytesIO, StringIO
from datetime import datetime, timezone, timedelta, date
from pathlib import Path
from decimal import Decimal
from time import perf_counter
import hashlib, json, os, uuid, zipfile
from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, Query, Request, Response, Path as ApiPath
from fastapi.responses import FileResponse, JSONResponse
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi import APIRouter, FastAPI, Depends, HTTPException, status, UploadFile, File, Query
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy.orm import Session, joinedload
from typing import Literal
from sqlalchemy import or_, func, text, and_
from app.database import get_db
from app.files import router as s3_files_router
from app.upload_limits import MIB, UploadLimitRoute, max_upload_size_mib, validate_file_size
from app.tables import (
    Base, User, Role, UserStatus, Form, AuthorDetails,
    FormStatus, Field, Coauthor, StoredFile,
    FileType, FormReturn, Expert, ExpertStatus, FormAssignment,
    ReturnReason, AssignmentStatus, ReviewOption, ExpertReview,
    ExpertReviewOption, ReviewStatus, FinalConclusion, ConclusionStatus,
    FormEvent, AuthorCertificate, CertificateAudit, AuthSession, MaterialType,
    CommissionSetting, AuditLog, DocumentTemplate)
from app.schemes import (
    UserRegister, TokenResponse, RefreshRequest, UserOut,
    RoleUpdate, FieldCreate, FieldExpertUpdate, UserLogin, UserStatusUpdate, FormDraftCreate,
    FormDraftUpdate, FormWithdrawal, FormSubmit, FormResponse, FormFileOut,
    ReturnRequest, AssignExperts, CoauthorOut, ReviewSave, ConclusionCreate,
    AuthorCertificateCreate, AuthorCertificateResponse, CertificateSignRequest,
    CertificateCheckRequest, IntakeCheck, SecretaryCard, RouteSelection, ChairChange, StartReview,
    AdminUserCreate, FieldUpdate, DirectoryCreate, DirectoryUpdate, ReviewOptionUpdate, ChangeMember,
    ExpertCreate, ExpertUpdate, CommissionSettingUpdate, DocumentTemplateCreate, DocumentTemplateUpdate)
from app.auth import (
    hash_password, verify_password, start_session, session_tokens, read_session_token,
    get_current_user, require_role, security)
from app.dependencies.permissions import get_owned_form, get_expert_assignment, get_secretary_form, secretary_visible_forms
from app.certificate_service import (
    MATERIAL_LABELS, normalize_material_type, build_certificate_docx,
    build_certificate_pdf,
)

from app import conclusions, expert_availability, external_review, material_uploads, review_documents
from app.material_pdf import validate_pdf
from app.opinions import lifespan as opinion_lifespan, confirmation_error


@asynccontextmanager
async def lifespan(app):
    async with opinion_lifespan(app):
        tasks = [asyncio.create_task(review_documents.retry_review_deletions())]
        workers = int(os.getenv("MATERIAL_UPLOAD_WORKERS", "2"))
        if workers > 0:
            tasks.extend(asyncio.create_task(material_uploads.run_worker(material_uploads.work_once))
                         for _ in range(workers))
            tasks.append(asyncio.create_task(material_uploads.run_worker(material_uploads.delete_once)))
        try:
            yield
        finally:
            for task in tasks:
                task.cancel()
            for task in tasks:
                with suppress(asyncio.CancelledError):
                    await task

app = FastAPI(lifespan=lifespan, title="Auth Service", description="REST API сервис авторизации с JWT (Access/Refresh)", version="1.0.0")
@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    if request.url.path not in {"/register", "/login", "/refresh"}:
        return await request_validation_exception_handler(request, exc)
    return JSONResponse(status_code=422, content={"detail": [
        {"loc": error["loc"], "msg": error["msg"], "type": error["type"]}
        for error in exc.errors()
    ]}, headers={"Cache-Control": "no-store"})


STORAGE_DIR = Path(os.getenv('STORAGE_DIR', '/app/storage'))
STORAGE_DIR.mkdir(parents=True, exist_ok=True)
upload_router = APIRouter(route_class=UploadLimitRoute)

def record_audit(db: Session, action: str, actor_id: int | None = None, *,
                 object_type: str | None = None, object_id: int | str | None = None,
                 request: Request | None = None, details: dict | None = None) -> AuditLog:
    client_ip = request.client.host if request and request.client else None
    entry = AuditLog(actor_id=actor_id, action=action, object_type=object_type,
                     object_id=str(object_id) if object_id is not None else None,
                     ip_address=client_ip, details=json.loads(json.dumps(details or {}, ensure_ascii=False, default=str)))
    db.add(entry)
    return entry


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
def register(data: UserRegister, request: Request, db: Session = Depends(get_db)):
    existing = db.query(User).filter(User.email == data.email).first()
    if existing:
        raise HTTPException(status_code=409, detail="Пользователь с такой почтой уже существует")
    default_role = db.query(Role).filter(Role.code == "author").first()
    if not default_role:
        raise HTTPException(status_code=500, detail="Начальная роль не назначена")

    user = User(full_name=data.full_name, email=data.email, password_hash=hash_password(data.password), role_id=default_role.id)
    try:
        db.add(user)
        db.flush()
        record_audit(db, "user_registered", user.id, object_type="user", object_id=user.id,
                     request=request, details={"role": default_role.code})
        db.commit()
    except Exception:
        db.rollback()
        raise
    return UserOut(id=user.id, full_name=user.full_name, email=user.email, role=default_role.code)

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
def login(data: UserLogin, response: Response, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == data.email).first()
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Неверная информация")
    if user.status == UserStatus.BLOCKED:
        raise HTTPException(status_code=403, detail="Аккаунт заблокирован")
    if not user.role:
        raise HTTPException(status_code=403, detail="NO_ROLE")

    now = datetime.now(timezone.utc)
    user.last_login = now
    tokens = start_session(db, user, now)
    record_audit(db, "login", user.id, object_type="user", object_id=user.id,
                 request=request, details={"role": user.role.code})
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return tokens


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
def refresh_token(data: RefreshRequest, response: Response, db: Session = Depends(get_db)):
    payload, user_id = read_session_token(data.refresh_token, "refresh")
    session = db.query(AuthSession).filter(
        AuthSession.id == payload["sid"], AuthSession.user_id == user_id
    ).with_for_update().first()
    now = datetime.now(timezone.utc)
    if session is None or session.expires_at <= now or session.refresh_id != payload.get("jti"):
        raise HTTPException(401, "Токен обновления истёк или уже использован")

    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(401, "Пользователь не найден")
    if user.status == UserStatus.BLOCKED:
        raise HTTPException(403, "Аккаунт заблокирован")
    if not user.role:
        raise HTTPException(403, "NO_ROLE")
    session.refresh_id = str(uuid.uuid4())
    tokens = session_tokens(user, session, now)
    db.commit()
    response.headers["Cache-Control"] = "no-store"
    return tokens


@app.post("/logout", status_code=204, tags=["Auth"])
def logout(credentials: HTTPAuthorizationCredentials = Depends(security), db: Session = Depends(get_db)):
    payload, user_id = read_session_token(credentials.credentials, "access")
    db.query(AuthSession).filter(
        AuthSession.id == payload["sid"], AuthSession.user_id == user_id
    ).delete()
    db.commit()
    return Response(status_code=204)


@app.get("/me", response_model=UserOut, tags=["Users"], summary="Профиль текущего пользователя")
def get_me(current_user: User = Depends(get_current_user)):
    return UserOut(id=current_user.id, full_name=current_user.full_name, email=current_user.email, role=current_user.role.code)


def chair_state(db: Session, user_id: int):
    row = db.execute(text("""
        SELECT id, enabled FROM chair_authority_events
        WHERE user_id = :uid ORDER BY id DESC LIMIT 1
    """), {"uid": user_id}).first()
    return (row.id, row.enabled) if row else (0, False)


def change_chair(db: Session, user_id: int, actor: int, enabled: bool):
    db.execute(text("""
        INSERT INTO chair_authority_events (user_id, actor_id, enabled)
        VALUES (:uid, :actor, :enabled)
    """), {"uid": user_id, "actor": actor, "enabled": enabled})


@app.get("/admin/chairs", tags=["Admin"])
def list_chairs(db: Session = Depends(get_db), admin: User = Depends(require_role("admin"))):
    return db.execute(text("""
        SELECT u.id, u.full_name, e.subdivision, COALESCE(c.id, 0) AS revision,
               COALESCE(c.enabled, false) AS enabled
        FROM users u JOIN roles r ON r.id = u.role_id
        JOIN experts e ON e.user_id = u.id
        LEFT JOIN LATERAL (
            SELECT id, enabled FROM chair_authority_events
            WHERE user_id = u.id ORDER BY id DESC LIMIT 1
        ) c ON true
        WHERE r.code = 'expert' AND u.status = 'active'
        ORDER BY u.full_name, u.id
    """)).mappings().all()


@app.put("/admin/chairs/{user_id}", tags=["Admin"])
def set_chair(user_id: int, data: ChairChange, request: Request, db: Session = Depends(get_db),
              admin: User = Depends(require_role("admin"))):
    lock_admin_access(db, admin)
    target = db.query(User).filter_by(id=user_id).with_for_update().first()
    if (not target or target.status != UserStatus.ACTIVE or not target.role
            or target.role.code != "expert" or not db.query(Expert.id).filter_by(user_id=user_id).first()):
        raise HTTPException(409, "Нужен действующий профиль эксперта")
    revision, enabled = chair_state(db, user_id)
    if revision != data.revision:
        raise HTTPException(409, "Полномочия изменились. Обновите список")
    if data.enabled != enabled:
        change_chair(db, user_id, admin.id, data.enabled)
        record_audit(db, "chair_authority_changed", admin.id, object_type="user", object_id=user_id,
                     request=request, details={"enabled": data.enabled})
        db.commit()
    return {"id": user_id, "enabled": data.enabled}


@app.get('/admin/roles', tags=['Admin'], summary='Доступные роли пользователей')
def admin_roles(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    return [dict(id=item.id, code=item.code, description=item.description)
            for item in db.query(Role).order_by(Role.code).all()]


@app.get('/admin/users', tags=['Admin'], summary='Список пользователей')
def get_users(search: str | None = Query(default=None, max_length=255),
              role: str | None = Query(default=None, max_length=100),
              status_filter: UserStatus | None = Query(default=None, alias='status'),
              skip: int = Query(default=0, ge=0), limit: int = Query(default=50, ge=1, le=100),
              db: Session = Depends(get_db), user: User = Depends(require_role('admin'))):
    query = db.query(User).join(Role, isouter=True)
    if search:
        pattern = f"%{search.strip()}%"
        query = query.filter(or_(User.full_name.ilike(pattern), User.email.ilike(pattern)))
    if role:
        query = query.filter(Role.code == role)
    if status_filter:
        query = query.filter(User.status == status_filter)
    rows = query.order_by(User.full_name, User.id).offset(skip).limit(limit).all()
    return [{"id": item.id, "full_name": item.full_name, "email": item.email,
             "role": item.role.code if item.role else None, "status": item.status.value,
             "last_login": item.last_login}
            for item in rows]


@app.post('/admin/users', response_model=UserOut, status_code=201, tags=['Admin'], summary='Создать пользователя')
def create_user(data: AdminUserCreate, request: Request, db: Session = Depends(get_db),
                admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    if db.query(User.id).filter(func.lower(User.email) == data.email.lower()).first():
        raise HTTPException(409, 'Пользователь с таким email уже существует')
    role = db.query(Role).filter_by(code=data.role_name).first()
    if not role:
        raise HTTPException(400, 'Указанная роль не существует')
    user = User(full_name=data.full_name.strip(), email=data.email,
                password_hash=hash_password(data.password), role_id=role.id, status=UserStatus.ACTIVE)
    db.add(user)
    db.flush()
    record_audit(db, 'user_created', admin.id, object_type='user', object_id=user.id,
                 request=request, details={'role': role.code})
    db.commit()
    return UserOut(id=user.id, full_name=user.full_name, email=user.email, role=role.code)


@app.get('/admin/fields', tags=['Admin'])
def admin_fields(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    return [dict(id=f.id, code=f.code, name=f.name, description=f.description,
                 route=f.route, is_active=f.is_active)
            for f in db.query(Field).order_by(Field.name, Field.id).all()]


@app.get('/admin/fields/{field_id}/experts', tags=['Admin'])
def field_experts(field_id: int, db: Session = Depends(get_db),
                  admin: User = Depends(require_role('admin'))):
    if not db.get(Field, field_id):
        raise HTTPException(404, "Направление не найдено")
    return db.execute(text("""
        SELECT e.id, u.full_name AS name, e.subdivision, :fid = ANY(e.fields) AS enabled,
               e.status = 'available' AS available,
               COALESCE((SELECT enabled FROM chair_authority_events WHERE user_id = u.id
                         ORDER BY id DESC LIMIT 1), false) AS chair
        FROM experts e JOIN users u ON e.user_id = u.id JOIN roles r ON r.id = u.role_id
        WHERE r.code = 'expert' AND u.status = 'active'
        ORDER BY u.full_name, e.id
    """), {"fid": field_id}).mappings().all()


@app.put('/admin/fields/{field_id}/experts/{expert_id}', tags=['Admin'])
def set_field_expert(field_id: int, expert_id: int, data: FieldExpertUpdate,
                     db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    field = db.query(Field).filter_by(id=field_id, is_active=True).with_for_update(read=True).first()
    if not field:
        raise HTTPException(409, "Выберите действующее направление")
    expert = db.query(Expert).filter_by(id=expert_id).with_for_update().first()
    if not expert or not db.query(User).join(User.role).filter(
        User.id == expert.user_id, User.status == UserStatus.ACTIVE, Role.code == "expert"
    ).with_for_update(read=True, of=User).first():
        raise HTTPException(409, "Профиль эксперта недоступен")
    if data.enabled and field_id not in expert.fields:
        expert.fields = [*expert.fields, field_id]
    elif not data.enabled:
        expert.fields = [item for item in expert.fields if item != field_id]
    record_audit(db, 'expert_field_changed', admin.id, object_type='expert', object_id=expert.id,
                 details={'field_id': field_id, 'enabled': data.enabled})
    db.commit()
    return dict(id=expert_id, enabled=data.enabled)


@app.post('/admin/fields', tags=['Admin'], status_code=201)
def create_field(data: FieldCreate, request: Request, db: Session = Depends(get_db),
                 admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    db.execute(text('SELECT pg_advisory_xact_lock(691734280520)'))
    if db.query(Field.id).filter(func.lower(Field.name) == data.name.lower()).first():
        raise HTTPException(409, 'Направление с таким названием уже существует')
    field = Field(name=data.name, code='custom-' + uuid.uuid4().hex, description=data.description,
                  route=data.route, is_active=True)
    db.add(field)
    db.flush()
    record_audit(db, 'field_created', admin.id, object_type='field', object_id=field.id,
                 request=request, details={'name': field.name, 'route': field.route})
    db.commit()
    db.refresh(field)
    return dict(id=field.id, code=field.code, name=field.name, description=field.description,
                route=field.route, is_active=field.is_active)


@app.patch('/admin/fields/{field_id}', tags=['Admin'])
def update_field(field_id: int, data: FieldUpdate, request: Request,
                 db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    field = db.query(Field).filter_by(id=field_id).with_for_update().first()
    if field is None:
        raise HTTPException(404, 'Направление не найдено')
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, 'Укажите изменения')
    if 'name' in changes and db.query(Field.id).filter(
            func.lower(Field.name) == changes['name'].lower(), Field.id != field.id).first():
        raise HTTPException(409, 'Направление с таким названием уже существует')
    old = {key: getattr(field, key) for key in changes}
    for key, value in changes.items():
        setattr(field, key, value)
    record_audit(db, 'field_updated', admin.id, object_type='field', object_id=field.id,
                 request=request, details={'before': old, 'after': changes})
    db.commit()
    return dict(id=field.id, code=field.code, name=field.name, description=field.description,
                route=field.route, is_active=field.is_active)


@app.get('/material-types', tags=['Forms'], summary='Список активных видов материала')
def list_material_types(db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    return [dict(id=item.id, code=item.code, name=item.name)
            for item in db.query(MaterialType).filter_by(is_active=True).order_by(MaterialType.name).all()]


@app.get('/admin/material-types', tags=['Admin'])
def admin_material_types(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    return [dict(id=item.id, code=item.code, name=item.name, is_active=item.is_active)
            for item in db.query(MaterialType).order_by(MaterialType.name, MaterialType.id).all()]


@app.post('/admin/material-types', status_code=201, tags=['Admin'])
def create_material_type(data: DirectoryCreate, request: Request, db: Session = Depends(get_db),
                         admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    if db.query(MaterialType.id).filter(or_(func.lower(MaterialType.code) == data.code.lower(),
                                            func.lower(MaterialType.name) == data.name.lower())).first():
        raise HTTPException(409, 'Вид материала с таким кодом или названием уже существует')
    item = MaterialType(code=data.code.lower(), name=data.name, is_active=True)
    db.add(item)
    db.flush()
    record_audit(db, 'material_type_created', admin.id, object_type='material_type', object_id=item.id,
                 request=request, details={'code': item.code, 'name': item.name})
    db.commit()
    return dict(id=item.id, code=item.code, name=item.name, is_active=item.is_active)


@app.patch('/admin/material-types/{item_id}', tags=['Admin'])
def update_material_type(item_id: int, data: DirectoryUpdate, request: Request,
                         db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    item = db.query(MaterialType).filter_by(id=item_id).with_for_update().first()
    if not item:
        raise HTTPException(404, 'Вид материала не найден')
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, 'Укажите изменения')
    if 'name' in changes and db.query(MaterialType.id).filter(
            func.lower(MaterialType.name) == changes['name'].lower(), MaterialType.id != item.id).first():
        raise HTTPException(409, 'Вид материала с таким названием уже существует')
    before = {key: getattr(item, key) for key in changes}
    for key, value in changes.items():
        setattr(item, key, value)
    record_audit(db, 'material_type_updated', admin.id, object_type='material_type', object_id=item.id,
                 request=request, details={'before': before, 'after': changes})
    db.commit()
    return dict(id=item.id, code=item.code, name=item.name, is_active=item.is_active)


@app.get('/admin/return-reasons', tags=['Admin'])
def admin_return_reasons(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    return [dict(id=item.id, code=item.code, name=item.name, is_active=item.is_active)
            for item in db.query(ReturnReason).order_by(ReturnReason.name, ReturnReason.id).all()]


@app.post('/admin/return-reasons', status_code=201, tags=['Admin'])
def create_return_reason(data: DirectoryCreate, request: Request, db: Session = Depends(get_db),
                         admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    if db.query(ReturnReason.id).filter(or_(func.lower(ReturnReason.code) == data.code.lower(),
                                            func.lower(ReturnReason.name) == data.name.lower())).first():
        raise HTTPException(409, 'Причина возврата с таким кодом или названием уже существует')
    item = ReturnReason(code=data.code.lower(), name=data.name, is_active=True)
    db.add(item)
    db.flush()
    record_audit(db, 'return_reason_created', admin.id, object_type='return_reason', object_id=item.id,
                 request=request, details={'code': item.code, 'name': item.name})
    db.commit()
    return dict(id=item.id, code=item.code, name=item.name, is_active=item.is_active)


@app.patch('/admin/return-reasons/{item_id}', tags=['Admin'])
def update_return_reason(item_id: int, data: DirectoryUpdate, request: Request,
                         db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    item = db.query(ReturnReason).filter_by(id=item_id).with_for_update().first()
    if not item:
        raise HTTPException(404, 'Причина возврата не найдена')
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, 'Укажите изменения')
    if 'name' in changes and db.query(ReturnReason.id).filter(
            func.lower(ReturnReason.name) == changes['name'].lower(), ReturnReason.id != item.id).first():
        raise HTTPException(409, 'Причина возврата с таким названием уже существует')
    before = {key: getattr(item, key) for key in changes}
    for key, value in changes.items():
        setattr(item, key, value)
    record_audit(db, 'return_reason_updated', admin.id, object_type='return_reason', object_id=item.id,
                 request=request, details={'before': before, 'after': changes})
    db.commit()
    return dict(id=item.id, code=item.code, name=item.name, is_active=item.is_active)


@app.get('/admin/review-options', tags=['Admin'])
def admin_review_options(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    return [dict(id=item.id, code=item.code, label=item.label, description=item.description,
                 sort_order=item.sort_order, is_active=item.is_active)
            for item in db.query(ReviewOption).order_by(ReviewOption.sort_order, ReviewOption.id).all()]


@app.patch('/admin/review-options/{item_id}', tags=['Admin'])
def update_review_option(item_id: int, data: ReviewOptionUpdate, request: Request,
                         db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    item = db.query(ReviewOption).filter_by(id=item_id).with_for_update().first()
    if not item:
        raise HTTPException(404, 'Формулировка не найдена')
    changes = data.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(422, 'Укажите изменения')
    before = {key: getattr(item, key) for key in changes}
    for key, value in changes.items():
        setattr(item, key, value)
    record_audit(db, 'review_option_updated', admin.id, object_type='review_option', object_id=item.id,
                 request=request, details={'code': item.code, 'before': before, 'after': changes})
    db.commit()
    return dict(id=item.id, code=item.code, label=item.label, description=item.description,
                sort_order=item.sort_order, is_active=item.is_active)


@app.get('/admin/experts', tags=['Admin'], summary='Реестр экспертов')
def admin_experts(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    rows = (db.query(Expert).join(Expert.user).options(joinedload(Expert.user))
            .order_by(User.full_name, Expert.id).all())
    load_by_id = dict(db.query(FormAssignment.expert_id, func.count(FormAssignment.id)).filter(
        FormAssignment.status == AssignmentStatus.ACTIVE).group_by(FormAssignment.expert_id).all())
    names = {field.id: field.name for field in db.query(Field).all()}
    experts_by_id = {item.id: item for item in rows}
    today = date.today()
    result = []
    for item in rows:
        load = load_by_id.get(item.id, 0)
        unavailable = (not expert_availability.available_for_assignment(item, today)
                       or bool(item.absence_from and item.absence_from <= today
                               and (item.absence_to is None or today <= item.absence_to)))
        substitute = experts_by_id.get(item.substitute)
        substitute_available = bool(
            substitute and expert_availability.available_for_assignment(substitute, today)
            and substitute.user.status == UserStatus.ACTIVE and substitute.user.role
            and substitute.user.role.code == 'expert'
            and not (substitute.absence_from and substitute.absence_from <= today
                     and (substitute.absence_to is None or today <= substitute.absence_to))
        )
        warning = ('Есть активные назначения, но нет доступного замещающего эксперта'
                   if load and unavailable and not substitute_available else None)
        result.append(dict(id=item.id, user_id=item.user_id, full_name=item.user.full_name,
                           email=item.user.email, work_position=item.work_position,
                           subdivision=item.subdivision,
                           fields=[dict(id=field_id, name=names.get(field_id)) for field_id in item.fields or []],
                           status=item.status.value, substitute=item.substitute,
                           absence_from=item.absence_from, absence_to=item.absence_to,
                           load=load, active_assignments=load, warning=warning,
                           availability=item.availability, accepts_urgent=item.accepts_urgent,
                           reserve_only=item.reserve_only,
                           user_status=item.user.status.value,
                           user_role=item.user.role.code if item.user.role else None))
    return result


def validate_expert_fields(db: Session, field_ids: list[int]):
    rows = db.query(Field).filter(Field.id.in_(field_ids), Field.is_active.is_(True)).all() if field_ids else []
    if len(rows) != len(set(field_ids)):
        raise HTTPException(422, 'Одно или несколько направлений не найдены или неактивны')


def expert_available(expert: Expert) -> bool:
    return expert_availability.available_for_assignment(expert, date.today())


def validate_substitute(db: Session, expert_id: int, substitute_id: int | None):
    if substitute_id is None:
        return
    substitute = db.query(Expert).join(Expert.user).filter(Expert.id == substitute_id).with_for_update(read=True).first()
    if (not substitute or substitute.id == expert_id or not expert_available(substitute)
            or substitute.user.status != UserStatus.ACTIVE
            or not substitute.user.role or substitute.user.role.code != 'expert'):
        raise HTTPException(422, 'Замещающий должен быть другим действующим и доступным экспертом')
    if substitute.substitute == expert_id:
        raise HTTPException(422, 'Нельзя создавать циклическое замещение')


@app.post('/admin/experts', status_code=201, tags=['Admin'])
def create_expert(data: ExpertCreate, request: Request, db: Session = Depends(get_db),
                  admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    user = db.query(User).filter_by(id=data.user_id).with_for_update().first()
    if not user or user.status != UserStatus.ACTIVE or not user.role or user.role.code != 'expert':
        raise HTTPException(409, 'Для реестра нужен активный пользователь с ролью expert')
    if db.query(Expert.id).filter_by(user_id=user.id).first():
        raise HTTPException(409, 'Профиль эксперта уже существует')
    try:
        expert_status = ExpertStatus(data.status)
    except ValueError:
        raise HTTPException(422, 'Некорректный статус эксперта')
    validate_expert_fields(db, data.fields)
    validate_substitute(db, 0, data.substitute)
    expert = Expert(user_id=user.id, full_name=user.full_name,
                    work_position=data.work_position.strip(), subdivision=data.subdivision.strip(),
                    fields=data.fields, status=expert_status, substitute=data.substitute,
                    absence_from=data.absence_from, absence_to=data.absence_to, load=0)
    db.add(expert)
    db.flush()
    record_audit(db, 'expert_created', admin.id, object_type='expert', object_id=expert.id,
                 request=request, details={'user_id': user.id, 'fields': data.fields, 'status': expert.status.value})
    db.commit()
    return dict(id=expert.id, user_id=user.id, full_name=user.full_name,
                work_position=expert.work_position, subdivision=expert.subdivision,
                fields=expert.fields, status=expert.status.value, substitute=expert.substitute,
                absence_from=expert.absence_from, absence_to=expert.absence_to, load=0)


@app.patch('/admin/experts/{expert_id}', tags=['Admin'])
def update_expert(expert_id: int, data: ExpertUpdate, request: Request,
                  db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    expert = db.query(Expert).filter_by(id=expert_id).with_for_update().first()
    if not expert:
        raise HTTPException(404, 'Профиль эксперта не найден')
    changes = data.model_dump(exclude_unset=True, exclude={'clear_substitute', 'clear_absence'})
    if not changes and not data.clear_substitute and not data.clear_absence:
        raise HTTPException(422, 'Укажите изменения')
    new_status = expert.status
    if 'status' in changes:
        try:
            new_status = ExpertStatus(changes.pop('status'))
        except ValueError:
            raise HTTPException(422, 'Некорректный статус эксперта')
    if 'fields' in changes:
        validate_expert_fields(db, changes['fields'])
    new_substitute = None if data.clear_substitute else changes.get('substitute', expert.substitute)
    validate_substitute(db, expert.id, new_substitute)
    if data.clear_substitute:
        changes['substitute'] = None
    elif 'substitute' in changes:
        changes['substitute'] = new_substitute
    if data.clear_absence:
        changes['absence_from'] = None
        changes['absence_to'] = None
    active_assignments = db.query(FormAssignment.id).filter(
        FormAssignment.expert_id == expert.id, FormAssignment.status == AssignmentStatus.ACTIVE).count()
    today = date.today()
    effective_absence_from = None if data.clear_absence else (
        data.absence_from if data.absence_from is not None else expert.absence_from)
    effective_absence_to = None if data.clear_absence else (
        data.absence_to if data.absence_to is not None else expert.absence_to)
    if (effective_absence_from and effective_absence_to
            and effective_absence_from > effective_absence_to):
        raise HTTPException(422, 'Дата начала отсутствия должна быть не позже даты окончания')
    absence_active = bool(effective_absence_from and effective_absence_from <= today
                          and (effective_absence_to is None or today <= effective_absence_to))
    if active_assignments and (new_status != ExpertStatus.AVAILABLE or absence_active) and not new_substitute:
        raise HTTPException(409, f'У эксперта {active_assignments} активных заявок. Назначьте замещающего')
    before = {key: getattr(expert, key) for key in changes}
    before['status'] = expert.status.value
    for key, value in changes.items():
        setattr(expert, key, value)
    expert.status = new_status
    if data.clear_absence:
        expert.absence_from = None
        expert.absence_to = None
    if data.absence_from is not None:
        expert.absence_from = data.absence_from
    if data.absence_to is not None:
        expert.absence_to = data.absence_to
    if expert.absence_from and expert.absence_to and expert.absence_from > expert.absence_to:
        raise HTTPException(422, 'Дата начала отсутствия должна быть не позже даты окончания')
    record_audit(db, 'expert_updated', admin.id, object_type='expert', object_id=expert.id,
                 request=request, details={'before': before, 'after': {key: getattr(expert, key) for key in before},
                                           'status': expert.status.value})
    db.commit()
    db.refresh(expert)
    return dict(id=expert.id, user_id=expert.user_id, full_name=expert.user.full_name,
                work_position=expert.work_position, subdivision=expert.subdivision,
                fields=expert.fields, status=expert.status.value, substitute=expert.substitute,
                absence_from=expert.absence_from, absence_to=expert.absence_to, load=active_assignments)


@app.get('/admin/commission-settings', tags=['Admin'])
def admin_commission_settings(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    settings = []
    for route in ("А", "Б"):
        minimum, quorum = commission_limits(route, db)
        settings.append(dict(route=route, minimum=minimum, quorum=quorum))
    return settings


@app.patch('/admin/commission-settings/{route}', tags=['Admin'])
def update_commission_settings(route: str, data: CommissionSettingUpdate, request: Request,
                              db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    if route not in ('А', 'Б'):
        raise HTTPException(404, 'Маршрут не найден')
    setting = db.query(CommissionSetting).filter_by(route=route).with_for_update().first()
    if not setting:
        raise HTTPException(404, 'Настройки маршрута не найдены')
    old_minimum, old_quorum = commission_limits(route, db)
    before = dict(minimum=old_minimum, quorum=old_quorum)
    setting.configured = True
    setting.minimum = data.minimum
    setting.quorum = data.quorum
    record_audit(db, 'commission_settings_updated', admin.id, object_type='commission_route', object_id=route,
                 request=request, details={'before': before, 'after': {'minimum': data.minimum, 'quorum': data.quorum}})
    db.commit()
    return dict(route=route, minimum=setting.minimum, quorum=setting.quorum)


def validate_template_content(code: str, content: str):
    variables = {
        'author_certificate': {'material_type', 'title', 'russian_title_line', 'authors',
                               'print_sheets', 'language', 'publication_place', 'first_disclosure_line',
                               'publication_date_line', 'signature_block'},
        'final_conclusion': {'document'},
    }
    pattern = r'{{([a-z_]+)}}'
    tokens = set(re.findall(pattern, content))
    rest = re.sub(pattern, '', content)
    if '{{' in rest or '}}' in rest or tokens - variables.get(code, set()):
        raise HTTPException(422, 'Недопустимая переменная шаблона')
    if code == 'final_conclusion' and '{{document}}' not in content:
        raise HTTPException(422, 'Включите в шаблон {{document}}')


@app.get('/admin/templates', tags=['Admin'])
def admin_templates(db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    return [dict(id=item.id, code=item.code, name=item.name, content=item.content, version=item.version,
                 is_active=item.is_active, created_by=item.created_by, created_at=item.created_at)
            for item in db.query(DocumentTemplate).order_by(DocumentTemplate.code, DocumentTemplate.version.desc()).all()]


@app.post('/admin/templates', status_code=201, tags=['Admin'])
def create_template(data: DocumentTemplateCreate, request: Request, db: Session = Depends(get_db),
                    admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    validate_template_content(data.code, data.content)
    if db.query(DocumentTemplate.id).filter_by(code=data.code, is_active=True).first():
        raise HTTPException(409, 'Активный шаблон с таким кодом уже существует; создайте новую версию')
    version = (db.query(func.max(DocumentTemplate.version)).filter_by(code=data.code).scalar() or 0) + 1
    item = DocumentTemplate(code=data.code, name=data.name, content=data.content,
                            version=version, is_active=True, created_by=admin.id)
    db.add(item)
    db.flush()
    record_audit(db, 'template_created', admin.id, object_type='document_template', object_id=item.id,
                 request=request, details={'code': item.code, 'version': version})
    db.commit()
    return dict(id=item.id, code=item.code, name=item.name, content=item.content,
                version=item.version, is_active=item.is_active)


@app.put('/admin/templates/{template_id}', tags=['Admin'])
def update_template(template_id: int, data: DocumentTemplateUpdate, request: Request,
                    db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    lock_admin_access(db, admin)
    current = db.query(DocumentTemplate).filter_by(id=template_id, is_active=True).with_for_update().first()
    if not current:
        raise HTTPException(404, 'Активная версия шаблона не найдена')
    validate_template_content(current.code, data.content)
    current.is_active = False
    db.flush()
    item = DocumentTemplate(code=current.code, name=data.name, content=data.content,
                            version=current.version + 1, is_active=True, created_by=admin.id)
    db.add(item)
    db.flush()
    record_audit(db, 'template_version_created', admin.id, object_type='document_template', object_id=item.id,
                 request=request, details={'code': item.code, 'previous_version': current.version,
                                           'version': item.version})
    db.commit()
    return dict(id=item.id, code=item.code, name=item.name, content=item.content,
                version=item.version, is_active=item.is_active)


@app.post('/admin/templates/{template_id}/preview', tags=['Admin'])
def preview_template(template_id: int, db: Session = Depends(get_db),
                     admin: User = Depends(require_role('admin'))):
    item = db.query(DocumentTemplate).filter_by(id=template_id).first()
    if not item:
        raise HTTPException(404, 'Шаблон не найден')
    if item.code == 'author_certificate':
        values = {'material_type': 'Статья', 'title': 'Тестовое название',
                  'russian_title_line': 'Название на русском языке: Тестовое название',
                  'authors': 'Иванов И. И. — Тестовый университет', 'print_sheets': '1.00',
                  'language': 'en', 'publication_place': 'Тестовый журнал',
                  'first_disclosure_line': 'Дата первого раскрытия: 01.01.2030',
                  'publication_date_line': 'Дата публикации: 15.01.2030',
                  'signature_block': 'Подписи авторов: Иванов И. И. __________________'}
    elif item.code == 'final_conclusion':
        values = {'document': 'Тестовое заключение\nНомер: DEMO-001\nРешение: тестовый пример'}
    else:
        values = {}
    preview = item.content
    for key, value in values.items():
        preview = preview.replace('{{' + key + '}}', value)
    preview = re.sub(r'{{\s*[a-zA-Z0-9_]+\s*}}', '[неизвестная переменная]', preview)
    return dict(id=item.id, code=item.code, version=item.version, preview=preview, sample_data='вымышленные данные')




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
def update_user_role(user_id: int, data: RoleUpdate, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_role("admin"))):
    lock_admin_access(db, admin)
    user = db.query(User).filter(User.id == user_id).with_for_update().first()
    if not user:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    role = db.query(Role).filter(Role.code == data.role_name).first()
    if not role:
        raise HTTPException(status_code=400, detail="Указанная роль не существует")

    if role.code != "admin":
        protect_last_admin(db, user)
    if user.role and user.role.code == "expert" and role.code != "expert":
        expert = db.query(Expert).filter_by(user_id=user.id).first()
        active_count = db.query(FormAssignment.id).join(Expert, FormAssignment.expert_id == Expert.id).filter(
            Expert.user_id == user.id, FormAssignment.status == AssignmentStatus.ACTIVE).count()
        if active_count:
            raise HTTPException(409, f"У эксперта {active_count} активных заявок. Сначала завершите или замените назначения")
        if expert and chair_state(db, user_id)[1]:
            change_chair(db, user_id, admin.id, False)
            record_audit(db, "chair_authority_changed", admin.id, object_type="user", object_id=user_id,
                         request=request, details={"enabled": False, "reason": "role_changed"})
    previous_role = user.role.code if user.role else None
    user.role_id = role.id
    record_audit(db, "user_role_changed", admin.id, object_type="user", object_id=user.id,
                 request=request, details={"from": previous_role, "to": role.code})
    db.commit()
    db.refresh(user)
    return UserOut(id=user.id, full_name=user.full_name, email=user.email, role=role.code)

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
def update_user_status(user_id: int, data: UserStatusUpdate, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_role("admin"))):
    lock_admin_access(db, admin)
    user = db.query(User).filter(User.id == user_id).with_for_update().first()
    if not user:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    try:
        new_status = UserStatus(data.status)
    except ValueError:
        raise HTTPException(status_code=400, detail="Некорректный статус")
    if new_status != UserStatus.ACTIVE:
        protect_last_admin(db, user)
        if user.role and user.role.code == "expert":
            active_count = db.query(FormAssignment.id).join(Expert, FormAssignment.expert_id == Expert.id).filter(
                Expert.user_id == user.id, FormAssignment.status == AssignmentStatus.ACTIVE).count()
            if active_count:
                raise HTTPException(409, f"У эксперта {active_count} активных заявок. Сначала завершите или замените назначения")
    if new_status != UserStatus.ACTIVE and chair_state(db, user_id)[1]:
        change_chair(db, user_id, admin.id, False)
        record_audit(db, "chair_authority_changed", admin.id, object_type="user", object_id=user_id,
                     request=request, details={"enabled": False, "reason": "user_blocked"})
    previous_status = user.status.value
    user.status = new_status
    record_audit(db, "user_status_changed", admin.id, object_type="user", object_id=user.id,
                 request=request, details={"from": previous_status, "to": new_status.value})
    db.commit()
    db.refresh(user)
    return UserOut(id=user.id, full_name=user.full_name, email=user.email, role=user.role.code if user.role else None)


def lock_admin_access(db, actor):
    # Serialize role and status changes before locking individual accounts.
    db.execute(text("SELECT pg_advisory_xact_lock(691734280519)"))
    db.refresh(actor)
    db.expire(actor, ["role"])
    if actor.status != UserStatus.ACTIVE or not actor.role or actor.role.code != "admin":
        raise HTTPException(403, "Полномочия администратора изменились")


def protect_last_admin(db, target):
    if target.status != UserStatus.ACTIVE or not target.role or target.role.code != "admin":
        return
    another = db.query(User.id).join(Role).filter(
        Role.code == "admin", User.status == UserStatus.ACTIVE, User.id != target.id).first()
    if not another:
        raise HTTPException(409, "Нельзя лишить систему последнего активного администратора")


def filtered_audit_rows(db: Session, *, date_from: datetime | None = None,
                        date_to: datetime | None = None, user_id: int | None = None,
                        action: str | None = None, object_type: str | None = None,
                        object_id: str | None = None, skip: int = 0, limit: int | None = 100):
    query = db.query(AuditLog, User.full_name, User.email).outerjoin(User, AuditLog.actor_id == User.id)
    if date_from:
        query = query.filter(AuditLog.created_at >= date_from)
    if date_to:
        query = query.filter(AuditLog.created_at <= date_to)
    if user_id:
        query = query.filter(AuditLog.actor_id == user_id)
    if action:
        query = query.filter(AuditLog.action == action)
    if object_type:
        query = query.filter(AuditLog.object_type == object_type)
    if object_id:
        query = query.filter(AuditLog.object_id == object_id)
    query = query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).offset(skip)
    if limit is not None:
        query = query.limit(limit)
    return query.all()


def audit_row(item, full_name, email):
    return dict(id=item.id, created_at=item.created_at, actor_id=item.actor_id,
                actor_name=full_name, actor_email=email, action=item.action,
                object_type=item.object_type, object_id=item.object_id,
                ip_address=item.ip_address, details=item.details)


@app.get('/admin/audit', tags=['Admin'], summary='Неизменяемый журнал действий')
def admin_audit(date_from: datetime | None = None, date_to: datetime | None = None,
               user_id: int | None = Query(default=None, gt=0), action: str | None = Query(default=None, max_length=100),
               object_type: str | None = Query(default=None, max_length=100),
               object_id: str | None = Query(default=None, max_length=100),
               skip: int = Query(default=0, ge=0), limit: int = Query(default=100, ge=1, le=500),
               db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, 'Начало периода не может быть позже окончания')
    rows = filtered_audit_rows(db, date_from=date_from, date_to=date_to, user_id=user_id,
                               action=action, object_type=object_type, object_id=object_id,
                               skip=skip, limit=limit)
    return [audit_row(*row) for row in rows]


@app.get('/admin/audit/export', tags=['Admin'], summary='Экспорт журнала действий')
def export_admin_audit(format: Literal['csv', 'xlsx'] = Query(default='csv'),
                       date_from: datetime | None = None, date_to: datetime | None = None,
                       user_id: int | None = Query(default=None, gt=0), action: str | None = None,
                       object_type: str | None = None, object_id: str | None = None,
                       db: Session = Depends(get_db), admin: User = Depends(require_role('admin'))):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(422, 'Начало периода не может быть позже окончания')
    rows = [audit_row(*row) for row in filtered_audit_rows(
        db, date_from=date_from, date_to=date_to, user_id=user_id, action=action,
        object_type=object_type, object_id=object_id, limit=None)]
    columns = ('id', 'created_at', 'actor_id', 'actor_name', 'actor_email', 'action',
               'object_type', 'object_id', 'ip_address', 'details')
    for row in rows:
        for key in columns:
            value = row.get(key)
            if isinstance(value, str) and value.lstrip().startswith(('=', '+', '-', '@')):
                row[key] = "'" + value
    if format == 'csv':
        output = StringIO()
        writer = csv.writer(output)
        writer.writerow(columns)
        for row in rows:
            writer.writerow([json.dumps(row.get(key), ensure_ascii=False, default=str)
                             if key == 'details' else row.get(key) for key in columns])
        content = output.getvalue().encode('utf-8-sig')
        return Response(content, media_type='text/csv; charset=utf-8',
                        headers={'Content-Disposition': 'attachment; filename="audit-log.csv"',
                                 'Cache-Control': 'no-store'})
    from openpyxl import Workbook
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = 'Аудит'
    sheet.append(columns)
    for row in rows:
        values = []
        for key in columns:
            value = row.get(key)
            if key == 'details':
                value = json.dumps(value, ensure_ascii=False, default=str)
            elif key == 'created_at' and value is not None and value.tzinfo is not None:
                value = value.astimezone(timezone.utc).replace(tzinfo=None)
            values.append(value)
        sheet.append(values)
    for cell in sheet[1]:
        cell.font = cell.font.copy(bold=True)
    sheet.freeze_panes = 'A2'
    sheet.auto_filter.ref = sheet.dimensions
    output = BytesIO()
    workbook.save(output)
    return Response(output.getvalue(),
                    media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Content-Disposition': 'attachment; filename="audit-log.xlsx"',
                             'Cache-Control': 'no-store'})


STATUS_LABELS = {
    FormStatus.DRAFT: "Черновик",
    FormStatus.SUBMITTED: "На проверке",
    FormStatus.VALUES_CHECK: "Проверка данных",
    FormStatus.ACCEPTED: "Принята",
    FormStatus.UNDER_REVIEW: "На экспертизе",
    FormStatus.AWAITING_APPROVEMENT: "Ожидает согласования",
    FormStatus.APPROVED: "Завершена",
    FormStatus.REJECTED: "Возвращена автору",
    FormStatus.ARCHIVED: "В архиве",
}


def available_form_actions(form: Form) -> list[str]:
    if form.status in (FormStatus.DRAFT, FormStatus.REJECTED):
        actions = ["edit", "save_draft", "generate_certificate"]
        if form.status == FormStatus.REJECTED:
            actions.append("view_return_reason")
        return actions
    if form.status in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK):
        return ["view", "withdraw"]
    if form.status == FormStatus.APPROVED:
        return ["view", "upload_theses"]
    return ["view"]


def record_form_event(db: Session, form: Form, actor_id: int | None, action: str, from_status: FormStatus | None = None, to_status: FormStatus | None = None, comment: str | None = None,) -> FormEvent:
    event = FormEvent(
        form_id=form.id,
        actor_id=actor_id,
        action=action,
        from_status=from_status.value if from_status else None,
        to_status=to_status.value if to_status else None,
        comment=comment,
    )
    db.add(event)
    return event


def form_status_message(db: Session, form: Form) -> str:
    if form.status == FormStatus.DRAFT:
        return "Черновик сохранен. Заполните обязательные поля и отправьте заявку."
    if form.status == FormStatus.SUBMITTED:
        return "Заявка отправлена и ожидает проверки комплекта материалов."
    if form.status == FormStatus.VALUES_CHECK:
        return "Проверяется комплектность и корректность данных заявки."
    if form.status == FormStatus.ACCEPTED:
        return "Заявка принята в работу."
    if form.status == FormStatus.UNDER_REVIEW:
        return "Заявку рассматривает комиссия. Ожидаются мнения экспертов."
    if form.status == FormStatus.AWAITING_APPROVEMENT:
        return "Заявка ожидает согласования."
    if form.status == FormStatus.APPROVED:
        return "Экспертиза завершена. Проверьте решение и ограничения в заключении."
    if form.status == FormStatus.REJECTED:
        latest_return = db.query(FormReturn).filter(
            FormReturn.form_id == form.id
        ).order_by(FormReturn.created_at.desc(), FormReturn.id.desc()).first()
        if latest_return:
            return f"Заявка возвращена автору. Причина: {latest_return.reason}"
        return "Заявка возвращена автору. Ознакомьтесь с замечаниями."
    if form.status == FormStatus.ARCHIVED:
        return "Заявка находится в архиве."
    return form.status.value


def serialize_form(db: Session, form: Form, include_history: bool = True, *, author_details=False) -> dict:
    details = db.get(AuthorDetails, form.id) if author_details else None
    original_id = details.original_id if details else None
    students = set(details.student_coauthors) if details else set()
    coauthor_ids = form.coauthors_id or []
    file_ids = form.files_id or []
    coauthors_by_id = {}
    if coauthor_ids:
        coauthors_by_id = {
            item.id: item
            for item in db.query(Coauthor).filter(Coauthor.id.in_(coauthor_ids)).all()
        }
    files_by_id = {}
    if file_ids:
        files_by_id = {
            item.id: item
            for item in db.query(StoredFile).filter(StoredFile.id.in_(file_ids), StoredFile.deleted_at.is_(None)).all()
        }
    coauthors = [coauthors_by_id[item_id] for item_id in coauthor_ids if item_id in coauthors_by_id]
    files = [files_by_id[item_id] for item_id in file_ids if item_id in files_by_id]
    actions = available_form_actions(form)
    if form.status in (FormStatus.DRAFT, FormStatus.REJECTED):
        latest_certificate = db.query(AuthorCertificate).filter(AuthorCertificate.form_id == form.id).order_by(AuthorCertificate.version.desc()).first()
        if latest_certificate and (not details or latest_certificate.version > details.invalidated_through) and (
            latest_certificate.title.strip() == (form.title or "").strip()
            and latest_certificate.material_type == normalize_material_type(form.type)
            and form.print_sheets is not None
            and Decimal(latest_certificate.print_sheets) == Decimal(form.print_sheets)
        ):
            if latest_certificate.signed_at is None:
                actions.append("sign_certificate")
            elif latest_certificate.scan_file_id is None:
                actions.append("upload_certificate_scan")
            else:
                actions.append("submit")
    history = []
    if include_history:
        history = [
            {
                "id": item.id,
                "action": item.action,
                "from_status": item.from_status,
                "to_status": item.to_status,
                "comment": item.comment,
                "actor_id": item.actor_id if item.actor_id == form.author_id else None,
                "created_at": item.created_at,
            }
            for item in db.query(FormEvent).filter(FormEvent.form_id == form.id).order_by(FormEvent.created_at.asc(), FormEvent.id.asc()).all()
        ]
    withdrawn = form.status == FormStatus.ARCHIVED and db.query(FormEvent.id).filter_by(
        form_id=form.id, action="withdrawn").first() is not None
    label = "Отозвана" if withdrawn else STATUS_LABELS.get(form.status, form.status.value)
    if form.status == FormStatus.AWAITING_APPROVEMENT:
        action = db.query(FormEvent.action).filter(FormEvent.form_id == form.id,
            FormEvent.action.in_(("conclusion_registered", "conclusion_disagree"))
        ).order_by(FormEvent.id.desc()).limit(1).scalar()
        label = {"conclusion_registered": "На подписании", "conclusion_disagree": "Есть несогласие"}.get(
            action, "Мнения собраны")
    return {
        "original_id": original_id,
        "changes": details.changes if details else "",
        "revision": max((event["id"] for event in history), default=None),
        "version": (sum(event["action"] in ("submitted", "resubmitted") for event in history)
                    if include_history else db.query(FormEvent.id).filter(
                        FormEvent.form_id == form.id, FormEvent.action.in_(("submitted", "resubmitted"))).count()),
        "id": form.id,
        "author_id": form.author_id,
        "author_name": form.author.full_name if form.author else "",
        "status": "withdrawn" if withdrawn else form.status.value,
        "status_label": label,
        "status_message": "Вы отозвали заявку до приёма." if withdrawn else form_status_message(db, form),
        "type": form.type,
        "title": form.title,
        "author_organization": form.author_organization,
        "editor": form.editor,
        "language": form.language,
        "direction": form.direction,
        "publication_place": form.publication_place,
        "publication_date": form.publication_date,
        "first_disclosure_date": form.first_disclosure_date,
        "print_sheets": form.print_sheets,
        "field_id": form.field_id,
        "field_name": form.field.name if form.field else None,
        **(dict(student=details.student, contact=details.contact, supervisor=details.supervisor,
                russian_title=details.russian_title, invalidated_through=details.invalidated_through) if details else {}),
        "coauthors": [CoauthorOut(student=item.id in students, id=item.id, full_name=item.full_name, organization=item.organization, work_position=item.work_position).model_dump() for item in coauthors],
        "files": [FormFileOut(id=item.id, name=item.name, type=item.type.value, size=item.size, checksum=item.checksum).model_dump() for item in files],
        "created_at": form.created_at,
        "updated_at": form.updated_at,
        "submitted_at": form.submitted_at,
        "is_critical": form.is_critical,
        "available_actions": actions,
        "history": history,
    }


def load_form_query(db):
    return db.query(Form).options(joinedload(Form.field), joinedload(Form.author))


def apply_form_data(db: Session, form: Form, data: FormDraftCreate, partial: bool = False) -> None:
    details = db.get(AuthorDetails, form.id)
    if details is None:
        details = AuthorDetails(form_id=form.id, student=False, student_coauthors=[],
                                supervisor="", russian_title="", invalidated_through=0)
        db.add(details)

    if partial and "original_id" in data.model_fields_set and data.original_id != details.original_id:
        raise HTTPException(409, "Нельзя менять исходную заявку")
    if not partial and data.original_id:
        source = db.query(Form).filter_by(id=data.original_id, author_id=form.author_id).with_for_update(
            read=True, of=Form).first()
        if not source:
            raise HTTPException(404, "Исходная заявка не найдена")
        if not conclusions.approved_copy(db, source):
            raise HTTPException(409, "Нужно утверждённое заключение по исходной заявке")
        details.original_id = source.id
    if details.original_id:
        if not partial or "changes" in data.model_fields_set:
            if not data.changes.strip():
                raise HTTPException(422, "Опишите существенные изменения")
            details.changes = data.changes.strip()
    elif data.changes.strip():
        raise HTTPException(422, "Для описания изменений укажите исходную заявку")

    def certificate_fields():
        return (form.title, form.type, form.author_organization, form.language, form.print_sheets,
                form.publication_place, form.publication_date, form.first_disclosure_date,
                tuple(form.coauthors_id or []), details.student, tuple(details.student_coauthors),
                details.supervisor, details.russian_title, details.changes)

    previous = certificate_fields()
    for key in ("student", "contact", "supervisor", "russian_title"):
        if key in data.model_fields_set:
            value = getattr(data, key)
            setattr(details, key, value.strip() if isinstance(value, str) else value)
    if details.contact and not details.student and not details.contact.lower().endswith("@sirius.ru"):
        raise HTTPException(422, "Для работника укажите контакт @sirius.ru")
    scalar_fields = (
        "type", "title", "author_organization", "editor",
        "language", "direction", "publication_place", "publication_date",
        "first_disclosure_date", "print_sheets",
    )
    for key in scalar_fields:
        if not partial or key in data.model_fields_set:
            setattr(form, key, getattr(data, key))
    if not partial or "field" in data.model_fields_set:
        if data.field is None:
            form.field_id = None
        else:
            selected_field = (db.query(Field).filter(Field.name == data.field, Field.is_active.is_(True)).first())
            if selected_field is None:
                raise HTTPException(422, "Указанное направление не найдено или неактивно")
            form.field_id = selected_field.id
    if not partial or "coauthors" in data.model_fields_set:
        coauthor_ids: list[int] = []
        students: list[int] = []
        for item in data.coauthors:
            if item.id is not None:
                if item.id not in (form.coauthors_id or []):
                    raise HTTPException(422, "Соавтор не найден в этой заявке")
                coauthor = db.get(Coauthor, item.id)
                if coauthor is None:
                    raise HTTPException(422, "Соавтор не найден")
            else:
                # Reuse matching entries within this draft only. Existing shared
                # rows remain readable through their current forms and immutable.
                known_ids = (form.coauthors_id or []) + coauthor_ids
                coauthor = (db.query(Coauthor).filter(
                    Coauthor.id.in_(known_ids), Coauthor.full_name == item.full_name,
                    Coauthor.organization == item.organization,
                    Coauthor.work_position == item.work_position,
                ).first() if known_ids else None)
                if coauthor is None:
                    coauthor = Coauthor(full_name=item.full_name, organization=item.organization, work_position=item.work_position)
                    db.add(coauthor)
                    db.flush()
            if coauthor.id in coauthor_ids:
                raise HTTPException(422, "Соавтор указан дважды")
            coauthor_ids.append(coauthor.id)
            if item.student or ("student" not in item.model_fields_set and coauthor.id in details.student_coauthors):
                students.append(coauthor.id)
        form.coauthors_id = coauthor_ids
        details.student_coauthors = students
    if partial and previous != certificate_fields():
        latest_version = db.query(func.max(AuthorCertificate.version)).filter_by(form_id=form.id).scalar()
        if latest_version:
            details.invalidated_through = latest_version
    if not partial or "file_ids" in data.model_fields_set:
        file_ids = list(dict.fromkeys(data.file_ids))
        found = (db.query(StoredFile).filter(StoredFile.id.in_(file_ids), StoredFile.uploaded_by == form.author_id,
                                                 StoredFile.deleted_at.is_(None),
                                                 or_(StoredFile.material_form_id.is_(None),
                                                     StoredFile.material_form_id == form.id)).all() if file_ids else [])
        if len(found) != len(file_ids):
            raise HTTPException(422, "Файлы не найдены или принадлежат другому пользователю",)
        if form.status != FormStatus.APPROVED and any(item.type == FileType.THESES for item in found):
            raise HTTPException(422, "Тезисы можно приложить только после согласования заявки")
        if details.original_id and file_ids:
            source = db.get(Form, details.original_id)
            if set(source.files_id or []).intersection(file_ids):
                raise HTTPException(422, "Для повторной экспертизы загрузите новый комплект")
        removed_ids = set(form.files_id or []) - set(file_ids)
        material_uploads.discard_unsubmitted_materials(db, form, removed_ids)
        form.files_id = file_ids


def working_days_between(start_date: date, end_date: date) -> int:
    days = 0
    cursor = start_date
    while cursor < end_date:
        cursor += timedelta(days=1)
        if cursor.weekday() < 5:
            days += 1
    return days


def is_russian_language(language: str | None) -> bool:
    return (language or "ru").strip().casefold() in {"ru", "русский", "russian"}


def validate_file_content(filename: str, file_type: FileType, content: bytes) -> None:
    suffix = Path(filename).suffix.casefold()
    allowed = {
        FileType.MATERIAL: {".docx", ".odt", ".pdf", ".rtf"},
        FileType.RESEARCH: {".doc", ".docx", ".pdf", ".png", ".jpg", ".jpeg"},
        FileType.THESES: {".doc", ".docx", ".pdf"},
        FileType.ABSTRACT: {".pdf", ".png", ".jpg", ".jpeg"},
        FileType.CERTIFICATE: {".docx", ".pdf"},
        FileType.CERTIFICATE_SCAN: {".pdf", ".png", ".jpg", ".jpeg"},
    }
    if suffix not in allowed[file_type]:
        raise HTTPException(415, "Недопустимый формат файла для выбранного типа")

    valid = False
    if suffix in {".docx", ".odt"}:
        try:
            with zipfile.ZipFile(BytesIO(content)) as archive:
                entries = archive.infolist()
                names = {entry.filename for entry in entries}
                required = ({"[Content_Types].xml", "word/document.xml"} if suffix == ".docx"
                            else {"content.xml", "mimetype"})
                max_file_size = max_upload_size_mib() * MIB
                expansion_limit = 3 * max_file_size
                valid = (
                    required <= names
                    and len(names) == len(entries) <= 4096
                    and sum(entry.file_size for entry in entries) <= expansion_limit
                    and all(not entry.flag_bits & 1 and not entry.filename.startswith(("/", "\\"))
                            and ".." not in entry.filename.replace("\\", "/").split("/")
                            for entry in entries)
                    and all(0 < archive.getinfo(name).file_size <= max_file_size for name in required)
                )
                if valid and suffix == ".odt":
                    with archive.open("mimetype") as mime:
                        valid = mime.read(64) == b"application/vnd.oasis.opendocument.text"
        except (zipfile.BadZipFile, OSError, RuntimeError, NotImplementedError):
            valid = False
    elif suffix == ".doc":
        valid = content.startswith(bytes.fromhex("D0CF11E0A1B11AE1"))
    elif suffix == ".pdf":
        valid = content.startswith(b"%PDF-")
    elif suffix == ".rtf":
        valid = content.startswith(b"{\\rtf")
    elif suffix in {".jpg", ".jpeg"}:
        valid = content.startswith(b"\xff\xd8\xff")
    elif suffix == ".png":
        valid = content.startswith(b"\x89PNG\r\n\x1a\n")
    if not valid:
        raise HTTPException(422, "Содержимое файла не соответствует его формату")


def save_stored_file(
    db: Session,
    filename: str,
    file_type: FileType,
    content: bytes,
    uploaded_by: int,
) -> tuple[StoredFile, Path]:
    suffix = Path(filename).suffix[:20]
    stored_name = f"{uuid.uuid4().hex}{suffix}"
    path = STORAGE_DIR / stored_name
    path.write_bytes(content)
    record = StoredFile(
        name=Path(filename).name,
        type=file_type,
        size=len(content),
        checksum=hashlib.sha256(content).hexdigest(),
        storage_path=str(path),
        uploaded_by=uploaded_by,
    )
    db.add(record)
    db.flush()
    return record, path


def serialize_certificate(db: Session, certificate: AuthorCertificate) -> dict:
    audit = db.query(CertificateAudit).filter(CertificateAudit.certificate_id == certificate.id).order_by(CertificateAudit.created_at.asc(), CertificateAudit.id.asc()).all()
    return {
        "id": certificate.id,
        "form_id": certificate.form_id,
        "version": certificate.version,
        "material_type": certificate.material_type,
        "title": certificate.title,
        "russian_title": certificate.russian_title,
        "print_sheets": certificate.print_sheets,
        "pdf_file_id": certificate.pdf_file_id,
        "docx_file_id": certificate.docx_file_id,
        "all_authors_are_students": certificate.all_authors_are_students,
        "supervisor_full_name": certificate.supervisor_full_name,
        "signed_by": certificate.signed_by,
        "signed_by_name": certificate.signed_by_name,
        "signed_at": certificate.signed_at,
        "scan_file_id": certificate.scan_file_id,
        "scan_uploaded_at": certificate.scan_uploaded_at,
        "generation_ms": certificate.generation_ms,
        "audit": [
            {
                "id": item.id,
                "event": item.event,
                "actor_id": item.actor_id,
                "details": item.details,
                "created_at": item.created_at,
            }
            for item in audit if item.event != "intake"
        ],
    }


@app.get("/fields", tags=["Forms"], summary="Список активных направлений")
def list_fields(db: Session = Depends(get_db), user: User = Depends(require_role("author"))):
    return [{"id": item.id, "name": item.name, "code": item.code}
        for item in db.query(Field).filter(Field.is_active.is_(True)).order_by(Field.name).all()]


@app.post('/forms', response_model=FormResponse, status_code=201, tags=['Author'], summary='Создать черновик заявки')
def create_form(data: FormDraftCreate, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = Form(author_id=user.id, status=FormStatus.DRAFT)
    try:
        db.add(form)
        db.flush()
        apply_form_data(db, form, data)
        now = datetime.now(timezone.utc)
        form.created_at = now
        form.updated_at = now
        record_form_event(db, form, user.id, "draft_created", None, FormStatus.DRAFT)
        db.commit()
    except Exception:
        db.rollback()
        raise
    form = load_form_query(db).filter(Form.id == form.id).first()
    return serialize_form(db, form, author_details=True)


@app.get('/forms', response_model=list[FormResponse], tags=['Author'], summary='Мои заявки')
def my_forms(
    status_filter: FormStatus | Literal["withdrawn"] | None = Query(default=None, alias='status'),
    search: str | None = Query(default=None, min_length=1, max_length=255),
    material_type: str | None = Query(default=None, alias='type', max_length=100),
    date_from: date | None = None,
    date_to: date | None = None,
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    db: Session = Depends(get_db),
    user: User = Depends(require_role('author')),
):
    query = load_form_query(db).filter(Form.author_id == user.id, Form.deleted_at.is_(None))
    if status_filter == "withdrawn":
        query = query.filter(Form.status == FormStatus.ARCHIVED, Form.events.any(FormEvent.action == "withdrawn"))
    elif status_filter == FormStatus.ARCHIVED:
        query = query.filter(Form.status == status_filter, ~Form.events.any(FormEvent.action == "withdrawn"))
    elif status_filter is not None:
        query = query.filter(Form.status == status_filter)
    if material_type:
        query = query.filter(Form.type.ilike(f"%{material_type.strip()}%"))
    if date_from:
        query = query.filter(func.date(Form.created_at) >= date_from)
    if date_to:
        query = query.filter(func.date(Form.created_at) <= date_to)
    if search:
        pattern = f"%{search.strip()}%"
        query = query.filter(or_(Form.title.ilike(pattern), Form.publication_place.ilike(pattern), Form.editor.ilike(pattern), Form.direction.ilike(pattern),))
    forms = query.order_by(Form.created_at.desc(), Form.id.desc()).offset(skip).limit(limit).all()
    originals = dict(db.query(AuthorDetails.form_id, AuthorDetails.original_id).filter(
        AuthorDetails.form_id.in_([item.id for item in forms]), AuthorDetails.original_id.isnot(None)).all())
    return [dict(serialize_form(db, item, include_history=False), original_id=originals.get(item.id))
            for item in forms]


@app.get('/forms/{form_id}', response_model=FormResponse, tags=['Author'], summary='Получить свою заявку')
def get_my_form(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = load_form_query(db).filter(Form.id == form_id, Form.author_id == user.id, Form.deleted_at.is_(None)).with_for_update(read=True, of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    card = serialize_form(db, form, author_details=True)
    card["conclusion"] = conclusions.approved_copy(db, form)
    card["external_review"] = external_review.latest_events(db, form.id)
    card["versions"] = [dict(row) for row in db.execute(text("""
        SELECT version, submitted_at, certificate_version, data, files
        FROM form_submissions WHERE form_id = :fid ORDER BY version
    """), {"fid": form_id}).mappings()]
    return card


@app.post('/forms/{form_id}/withdraw', response_model=FormResponse, tags=['Author'])
def withdraw_form(form_id: int, data: FormWithdrawal, db: Session = Depends(get_db),
                  user: User = Depends(require_role('author'))):
    # Serialize against secretary intake. The archive event distinguishes withdrawal
    # from normal archival without changing the existing PostgreSQL enum.
    form = db.query(Form).filter_by(id=form_id, author_id=user.id, deleted_at=None).with_for_update(of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    if form.status not in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK) or data.revision != latest_event_id(db, form_id):
        raise HTTPException(409, "Состояние заявки изменилось. Обновите карточку перед отзывом")
    old_status = form.status
    form.status = FormStatus.ARCHIVED
    form.updated_at = datetime.now(timezone.utc)
    db.add(FormEvent(form_id=form.id, actor_id=user.id, action="withdrawn",
                     from_status=old_status.value, to_status="withdrawn"))
    material_uploads.remove_form_materials(db, form)
    db.commit()
    return get_my_form(form_id, db, user)


@app.delete('/forms/{form_id}', status_code=204, tags=['Author'],
            summary='Удалить черновик заявки и материалы из S3',
            description='Доступно для черновика и возвращённой заявки. Материалы сразу становятся недоступны, '
                        'удаление объектов S3 выполняется в фоне с повтором при сбое.')
def delete_draft(
    form_id: int = ApiPath(gt=0, description="Числовой ID черновика или возвращённой заявки автора."),
    revision: int = Query(gt=0, description="Ревизия удаляемого черновика из FormResponse.revision."),
    db: Session = Depends(get_db),
    user: User = Depends(require_role('author')),
):
    form = material_uploads.form_for_upload(db, user.id, form_id)
    if revision != latest_event_id(db, form_id):
        raise HTTPException(409, "Заявка изменилась. Обновите карточку перед удалением.")
    form.deleted_at = datetime.now(timezone.utc)
    record_form_event(db, form, user.id, "draft_deleted", form.status, None)
    material_uploads.remove_form_materials(db, form)
    db.commit()
    return Response(status_code=204)


@app.get('/forms/{form_id}/paper-instructions', tags=['Author'], summary='Инструкция по передаче бумажных оригиналов')
def paper_instructions(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = get_owned_form(db, form_id, user.id)
    return {
        "form_id": form.id,
        "available_after_submission": True,
        "when": "После электронной подачи заявки",
        "documents": ["Распечатанные материалы", "Оригинал подписанной авторской справки"],
        "delivery": {
            "organization": "ЦИСПТ",
            "floor": "2 этаж",
            "zone": "5.6",
            "office": "2.5",
            "address": "ЦИСПТ, 2 этаж, зона 5.6, каб. 2.5",
        },
        "note": "Электронная загрузка скана авторской справки не заменяет передачу оригинала.",
    }


@app.get('/forms/{form_id}/external-instructions', tags=['Author'], summary='Порядок подготовки служебной записки для внешней экспертизы')
def author_external_instructions(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = get_owned_form(db, form_id, user.id)
    return {
        "form_id": form.id,
        "status": form.status.value,
        "notice": "ЦИСПТ уведомляет ответственного автора или отправителя письмом.",
        "steps": [
            "Подготовить служебную записку на бумажном носителе.",
            "Получить подпись руководителя проекта или научного центра.",
            "Загрузить служебную записку в Тессу в раздел «Прочие СЗ».",
            "Провести согласование: ПО → ФЭУ → ЦИСПТ.",
            "Направлять материал на внешнюю экспертизу только после согласования служебной записки.",
        ],
        "demo_mode": "В демо этапы фиксируются вручную; интеграции с Тессой и отправки писем нет.",
        "history": external_review.latest_events(db, form.id),
    }


@app.get('/forms/{form_id}/history', tags=['Author'], summary='История заявки и комментарии')
def my_form_history(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    get_owned_form(db, form_id, user.id)
    rows = db.query(FormEvent).filter(FormEvent.form_id == form_id).order_by(FormEvent.created_at.asc(), FormEvent.id.asc()).all()
    return [
        {
            "id": item.id,
            "action": item.action,
            "from_status": item.from_status,
            "to_status": item.to_status,
            "comment": item.comment,
            "actor_id": item.actor_id if item.actor_id == user.id else None,
            "created_at": item.created_at,
        }
        for item in rows
    ]


@app.patch('/forms/{form_id}', response_model=FormResponse, tags=['Author'], summary='Изменить черновик или возвращенную заявку')
def update_form(form_id: int, data: FormDraftUpdate, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = db.query(Form).filter(Form.id == form_id, Form.author_id == user.id, Form.deleted_at.is_(None)).with_for_update(of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if data.revision is not None and latest_event_id(db, form_id) != data.revision:
        raise HTTPException(409, "Заявка изменилась в другой вкладке. Откройте её заново")
    if form.status not in (FormStatus.DRAFT, FormStatus.REJECTED):
        raise HTTPException(409, "Редактировать можно только черновик или возвращенную заявку")
    old_status = form.status
    try:
        apply_form_data(db, form, data, partial=True)
        form.updated_at = datetime.now(timezone.utc)
        record_form_event(db, form, user.id, "draft_saved", old_status, form.status)
        db.commit()
    except Exception:
        db.rollback()
        raise
    form = load_form_query(db).filter(Form.id == form_id).first()
    return serialize_form(db, form, author_details=True)


@app.post('/forms/{form_id}/submit', response_model=FormResponse, tags=['Author'], summary='Отправить заявку секретарю')
def submit_form(form_id: int, data: FormSubmit, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = load_form_query(db).filter(Form.id == form_id, Form.author_id == user.id, Form.deleted_at.is_(None)).with_for_update(of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if material_uploads.upload_in_progress(db, form.id):
        raise HTTPException(409, "Дождитесь завершения загрузки материала")
    if data.revision is not None and latest_event_id(db, form_id) != data.revision:
        raise HTTPException(409, "Заявка изменилась в другой вкладке. Откройте её заново")
    if form.status not in (FormStatus.DRAFT, FormStatus.REJECTED):
        raise HTTPException(409, "Заявка уже отправлена или находится в работе")

    missing = []
    if not normalize_material_type(form.type):
        missing.append("вид материала (статья, тезисы или презентационный материал)")
    if not form.title or not form.title.strip():
        missing.append("название материала")
    if not form.publication_place:
        missing.append("место публикации/раскрытия")
    if not form.publication_date:
        missing.append("дата публикации")
    if not form.field_id:
        missing.append("направление")
    if not form.print_sheets or Decimal(form.print_sheets) <= 0:
        missing.append("количество печатных листов")

    file_ids = list(dict.fromkeys(form.files_id or []))
    attached_files = (db.query(StoredFile).filter(StoredFile.id.in_(file_ids), StoredFile.uploaded_by == user.id).all() if file_ids else [])
    attached_by_id = {item.id: item for item in attached_files}
    if len(attached_by_id) != len(file_ids):
        missing.append("доступные файлы")
    if not any(item.type == FileType.MATERIAL for item in attached_files):
        missing.append("материал в формате DOCX, ODT, PDF или RTF")
    if not is_russian_language(form.language) and not any(item.type == FileType.ABSTRACT for item in attached_files):
        missing.append("реферат на русском языке")
    latest_certificate = db.query(AuthorCertificate).filter(AuthorCertificate.form_id == form.id).order_by(AuthorCertificate.version.desc()).first()
    details = db.get(AuthorDetails, form.id)
    if not details or not details.contact:
        missing.append("контактный email автора")
    if form.first_disclosure_date and form.publication_date and form.first_disclosure_date > form.publication_date:
        missing.append("дата первого раскрытия не позже публикации")
    signed_certificate_exists = bool(
        latest_certificate and details and latest_certificate.version > details.invalidated_through
        and certificate_matches_authors(form, details, latest_certificate)
        and latest_certificate.signed_at is not None
        and latest_certificate.scan_file_id is not None
        and latest_certificate.title.strip() == (form.title or "").strip()
        and latest_certificate.material_type == normalize_material_type(form.type)
        and form.print_sheets is not None
        and Decimal(latest_certificate.print_sheets) == Decimal(form.print_sheets)
    )
    if not signed_certificate_exists:
        missing.append("актуальная подписанная авторская справка и ее скан")
    if any(item.type == FileType.THESES for item in attached_files):
        raise HTTPException(422, "Тезисы можно приложить только после согласования заявки")
    if missing:
        raise HTTPException(422, {"message": "Заявка заполнена не полностью", "missing": missing})
    if not data.confirm_completeness:
        raise HTTPException(422, "Подтвердите комплектность заявки")

    deadline = form.first_disclosure_date or form.publication_date
    if deadline is None or working_days_between(date.today(), deadline) < 15:
        raise HTTPException(422, "До даты первого раскрытия/публикации должно оставаться не менее 15 рабочих дней")

    old_status = form.status
    now = datetime.now(timezone.utc)
    form.status = FormStatus.SUBMITTED
    form.submitted_at = now
    form.updated_at = now
    action = "resubmitted" if old_status == FormStatus.REJECTED else "submitted"
    record_form_event(db, form, user.id, action, old_status, FormStatus.SUBMITTED)
    db.flush()
    card = serialize_form(db, form, author_details=True)
    snapshot = {key: card[key] for key in (
        "type", "title", "language", "field_name", "publication_place", "publication_date",
        "first_disclosure_date", "editor", "print_sheets", "coauthors", "author_organization",
        "student", "contact", "supervisor", "russian_title", "original_id", "changes"
    )}
    snapshot["field"] = snapshot.pop("field_name")
    db.execute(text("""
        INSERT INTO form_submissions(form_id, version, submitted_at, certificate_version, data, files)
        VALUES (:fid, :version, :submitted, :certificate, CAST(:data AS jsonb), CAST(:files AS jsonb))
    """), dict(fid=form.id, version=card["version"], submitted=now, certificate=latest_certificate.version,
               data=json.dumps(snapshot, default=str), files=json.dumps(card["files"])))
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    form = load_form_query(db).filter(Form.id == form_id).first()
    return serialize_form(db, form, author_details=True)


@upload_router.post('/files', status_code=201, tags=['Author'], summary='Загрузить и проверить дополнительный файл заявки',
                    description='Для основного материала используйте POST /forms/{form_id}/material-uploads.')
async def upload_file(file: UploadFile = File(...), file_type: FileType = Query(..., alias='type'),
                      request: Request = None, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    if not file.filename:
        raise HTTPException(400, "Не указано имя файла")
    limit_mib = max_upload_size_mib()
    content = await file.read(limit_mib * MIB + 1)
    validate_file_size(len(content), limit_mib)
    if not content:
        raise HTTPException(422, "Пустой файл")
    validate_file_content(file.filename, file_type, content)
    if file_type == FileType.MATERIAL:
        if Path(file.filename).suffix.casefold() == ".pdf":
            validate_pdf(BytesIO(content))
        raise HTTPException(409, {
            "stage": "upload", "code": "form_scoped_upload_required",
            "message": "Загрузите основной материал через POST /forms/{form_id}/material-uploads.",
        })
    path = None
    try:
        record, path = save_stored_file(db, file.filename, file_type, content, user.id)
        db.flush()
        record_audit(db, "file_uploaded", user.id, object_type="file", object_id=record.id,
                     request=request, details={"type": record.type.value, "size": record.size})
        db.commit()
    except Exception:
        db.rollback()
        if path:
            path.unlink(missing_ok=True)
        raise
    return {'id': record.id, 'name': record.name, 'type': record.type.value, 'size': record.size, 'checksum': record.checksum}


@app.post('/forms/{form_id}/files/{file_id}', response_model=FormResponse, tags=['Author'], summary='Приложить тезисы после согласования')
def attach_approved_theses(form_id: int, file_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = get_owned_form(db, form_id, user.id)
    if form.status != FormStatus.APPROVED:
        raise HTTPException(409, "Тезисы можно приложить только после согласования заявки")
    stored_file = db.query(StoredFile).filter(StoredFile.id == file_id, StoredFile.uploaded_by == user.id, StoredFile.type == FileType.THESES,).first()
    if stored_file is None:
        raise HTTPException(404, "Файл тезисов не найден")
    file_ids = list(form.files_id or [])
    if file_id not in file_ids:
        file_ids.append(file_id)
        form.files_id = file_ids
        form.updated_at = datetime.now(timezone.utc)
        record_form_event(db, form, user.id, "theses_attached", form.status, form.status)
        db.commit()
    return serialize_form(db, load_form_query(db).filter(Form.id == form_id).first())


@app.get('/files/{file_id}', tags=['Files'], summary='Скачать файл заявки или авторскую справку')
def download_file(file_id: int, preview: bool = False, db: Session = Depends(get_db),
                  user: User = Depends(get_current_user)):
    stored_file = db.get(StoredFile, file_id)
    if stored_file is None or stored_file.deleted_at is not None:
        raise HTTPException(404, "Файл не найден")

    linked_forms = db.query(Form.id).filter(Form.author_id == stored_file.uploaded_by).filter(or_(
        Form.files_id.contains([file_id]),
        db.query(AuthorCertificate.id).filter(
            AuthorCertificate.form_id == Form.id,
            or_(AuthorCertificate.pdf_file_id == file_id, AuthorCertificate.docx_file_id == file_id,
                AuthorCertificate.scan_file_id == file_id),
        ).exists(),
    ))
    role = user.role.code
    allowed = False
    if role == "author":
        allowed = stored_file.uploaded_by == user.id
    elif role == "IECC_secretary":
        allowed = secretary_visible_forms(linked_forms).first() is not None
    elif role == "expert" and preview:
        allowed = linked_forms.join(FormAssignment, FormAssignment.form_id == Form.id).join(
            Expert, Expert.id == FormAssignment.expert_id
        ).filter(
            Form.status == FormStatus.UNDER_REVIEW,
            Expert.user_id == user.id,
            FormAssignment.status == AssignmentStatus.ACTIVE,
        ).first() is not None
    if not allowed:
        raise HTTPException(403, "Нет доступа к файлу")
    if stored_file.original_object_id is not None:
        return material_uploads.stream_material(stored_file, disposition="inline" if role == "expert" else "attachment")
    if not stored_file.storage_path or not Path(stored_file.storage_path).is_file():
        raise HTTPException(404, "Файл отсутствует в хранилище")
    return FileResponse(
        stored_file.storage_path,
        filename=stored_file.name,
        content_disposition_type="inline" if role == "expert" else "attachment",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
        # The client renders the preview from an authenticated Blob.
        media_type="application/octet-stream" if role == "expert" else None,
    )


@app.get('/forms/{form_id}/returns', tags=['Author'], summary='Причины возврата заявок')
def my_form_returns(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = get_owned_form(db, form_id, user.id)
    documents = {}
    for item in review_documents.published_documents(db, form.id):
        documents.setdefault(item["return_id"], []).append({
            "id": item["object_id"], "filename": item["filename"], "expert": None,
        })
    return [{"reason": item.reason, "reason_id": item.reason_id, "created_at": item.created_at,
             "documents": documents.get(item.id, []), "legacy_reviews_without_pdf": item.legacy_reviews_without_pdf}
        for item in db.query(FormReturn).filter(FormReturn.form_id == form.id)
        .order_by(FormReturn.created_at.desc(), FormReturn.id.desc()).all()]


def certificate_matches_authors(form, details, certificate):
    students = details.student and set(details.student_coauthors) == set(form.coauthors_id or [])
    if certificate.all_authors_are_students != students:
        return False
    if students and (len(details.supervisor.split()) < 2 or
                     (certificate.supervisor_full_name or "").strip() != details.supervisor):
        return False
    return is_russian_language(form.language) or (
        bool(details.russian_title) and (certificate.russian_title or "").strip() == details.russian_title
    )


def certificate_form(db, form_id, user_id):
    form = db.query(Form).filter_by(id=form_id, author_id=user_id, deleted_at=None).with_for_update(of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    if form.status not in (FormStatus.DRAFT, FormStatus.REJECTED):
        raise HTTPException(409, "Заявка уже отправлена")
    return form


@app.post('/forms/{form_id}/certificate', response_model=AuthorCertificateResponse, status_code=201, tags=['Author'], summary='Сформировать авторскую справку PDF и DOCX')
def create_author_certificate(form_id: int, data: AuthorCertificateCreate, db: Session = Depends(get_db), user: User = Depends(require_role('author')),):
    form = certificate_form(db, form_id, user.id)
    requested_type = normalize_material_type(data.material_type)
    form_type = normalize_material_type(form.type)
    if not requested_type or requested_type != form_type:
        raise HTTPException(422, "Вид материала в справке должен совпадать с заявкой")
    if not form.title or data.title.strip() != form.title.strip():
        raise HTTPException(422, "Название в справке должно полностью совпадать с названием материала")
    if form.print_sheets is None or Decimal(data.print_sheets) != Decimal(form.print_sheets):
        raise HTTPException(422, "Количество печатных листов должно совпадать с заявкой")
    if not is_russian_language(form.language) and not data.russian_title:
        raise HTTPException(422, "Для иностранного материала укажите название на русском языке")
    if data.all_authors_are_students and not (data.supervisor_full_name or "").strip():
        raise HTTPException(422, "Для обучающихся необходимо указать научного руководителя")

    details = db.get(AuthorDetails, form_id)
    if details and not certificate_matches_authors(form, details, data):
        raise HTTPException(422, "Сверьте перевод названия и сведения об обучающихся с заявкой")
    coauthor_ids = form.coauthors_id or []
    coauthors = db.query(Coauthor).filter(Coauthor.id.in_(coauthor_ids)).all() if coauthor_ids else []
    started_at = perf_counter()
    try:
        pdf_content = build_certificate_pdf(form, user, coauthors, data)
        docx_content = build_certificate_docx(form, user, coauthors, data)
        generation_ms = int((perf_counter() - started_at) * 1000)
        version = db.query(AuthorCertificate).filter(AuthorCertificate.form_id == form.id).count() + 1
        created_paths = []
        pdf_file, pdf_path = save_stored_file(db, f"author_certificate_{form.id}_v{version}.pdf", FileType.CERTIFICATE, pdf_content, user.id)
        created_paths.append(pdf_path)
        docx_file, docx_path = save_stored_file(db, f"author_certificate_{form.id}_v{version}.docx", FileType.CERTIFICATE, docx_content, user.id)
        created_paths.append(docx_path)
        certificate = AuthorCertificate(
            form_id=form.id,
            version=version,
            material_type=requested_type,
            title=form.title,
            russian_title=data.russian_title,
            print_sheets=form.print_sheets,
            pdf_file_id=pdf_file.id,
            docx_file_id=docx_file.id,
            all_authors_are_students=data.all_authors_are_students,
            supervisor_full_name=(data.supervisor_full_name or None),
            generation_ms=generation_ms,
        )
        db.add(certificate)
        db.flush()
        db.add(CertificateAudit(
            certificate_id=certificate.id,
            actor_id=user.id,
            event="generated",
            details=json.dumps({"version": version, "generation_ms": generation_ms}, ensure_ascii=False),
        ))
        record_form_event(db, form, user.id, "certificate_generated", form.status, form.status, f"Сформирована авторская справка, версия {version}")
        db.commit()
    except Exception:
        db.rollback()
        for created_path in locals().get("created_paths", []):
            created_path.unlink(missing_ok=True)
        raise
    certificate = db.query(AuthorCertificate).filter(AuthorCertificate.id == certificate.id).first()
    return serialize_certificate(db, certificate)


@app.get('/forms/{form_id}/certificate', response_model=list[AuthorCertificateResponse], tags=['Author'], summary='Список версий авторской справки')
def list_author_certificates(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    get_owned_form(db, form_id, user.id)
    rows = db.query(AuthorCertificate).filter(AuthorCertificate.form_id == form_id).order_by(AuthorCertificate.version.desc()).all()
    return [serialize_certificate(db, item) for item in rows]


@app.post('/forms/{form_id}/certificate/{certificate_id}/sign', response_model=AuthorCertificateResponse, tags=['Author'], summary='Зафиксировать подписание авторской справки')
def sign_author_certificate(form_id: int, certificate_id: int, data: CertificateSignRequest, db: Session = Depends(get_db), user: User = Depends(require_role('author')),):
    form = certificate_form(db, form_id, user.id)
    certificate = db.query(AuthorCertificate).filter(AuthorCertificate.id == certificate_id, AuthorCertificate.form_id == form_id,).first()
    if certificate is None:
        raise HTTPException(404, "Авторская справка не найдена")
    details = db.get(AuthorDetails, form_id)
    latest = db.query(func.max(AuthorCertificate.version)).filter_by(form_id=form_id).scalar()
    if certificate.version != latest or (details and certificate.version <= details.invalidated_through):
        raise HTTPException(409, "Сформируйте и используйте актуальную справку")
    if certificate.signed_at is not None:
        raise HTTPException(409, "Подписание уже зафиксировано")
    supervisor = (data.supervisor_full_name or certificate.supervisor_full_name or "").strip()
    if supervisor != (certificate.supervisor_full_name or "").strip():
        raise HTTPException(409, "Изменился руководитель. Сформируйте новую справку")
    if certificate.all_authors_are_students and not supervisor:
        raise HTTPException(422, "Необходимо указать научного руководителя")
    now = datetime.now(timezone.utc)
    certificate.signed_by = user.id
    certificate.signed_by_name = user.full_name
    certificate.signed_at = now
    if supervisor:
        certificate.supervisor_full_name = supervisor
    details = {"signed_by": user.full_name}
    if certificate.all_authors_are_students:
        details["supervisor"] = supervisor
    db.add(CertificateAudit(
        certificate_id=certificate.id,
        actor_id=user.id,
        event="signed",
        details=json.dumps(details, ensure_ascii=False),
        created_at=now,
    ))
    record_form_event(db, form, user.id, "certificate_signed", form.status, form.status, f"Подписана авторская справка, версия {certificate.version}")
    db.commit()
    db.refresh(certificate)
    return serialize_certificate(db, certificate)


@upload_router.post('/forms/{form_id}/certificate/{certificate_id}/scan', response_model=AuthorCertificateResponse, tags=['Author'], summary='Загрузить скан подписанной авторской справки')
async def upload_author_certificate_scan(form_id: int, certificate_id: int, file: UploadFile = File(...), db: Session = Depends(get_db), user: User = Depends(require_role('author')),):
    form = certificate_form(db, form_id, user.id)
    certificate = db.query(AuthorCertificate).filter(AuthorCertificate.id == certificate_id, AuthorCertificate.form_id == form_id,).first()
    if certificate is None:
        raise HTTPException(404, "Авторская справка не найдена")
    details = db.get(AuthorDetails, form_id)
    latest = db.query(func.max(AuthorCertificate.version)).filter_by(form_id=form_id).scalar()
    if certificate.version != latest or (details and certificate.version <= details.invalidated_through):
        raise HTTPException(409, "Сформируйте и используйте актуальную справку")
    if certificate.signed_at is None:
        raise HTTPException(409, "Сначала зафиксируйте подписание справки")
    if certificate.scan_file_id is not None:
        raise HTTPException(409, "Скан для этой версии справки уже загружен")
    if not file.filename:
        raise HTTPException(400, "Не указано имя файла")
    limit_mib = max_upload_size_mib()
    content = await file.read(limit_mib * MIB + 1)
    validate_file_size(len(content), limit_mib)
    if not content:
        raise HTTPException(422, "Пустой файл")
    validate_file_content(file.filename, FileType.CERTIFICATE_SCAN, content)
    path = None
    now = datetime.now(timezone.utc)
    try:
        stored_file, path = save_stored_file(db, file.filename, FileType.CERTIFICATE_SCAN, content, user.id)
        certificate.scan_file_id = stored_file.id
        certificate.scan_uploaded_at = now
        db.add(CertificateAudit(
            certificate_id=certificate.id,
            actor_id=user.id,
            event="scan_uploaded",
            details=json.dumps({"file_id": stored_file.id, "file_name": stored_file.name}, ensure_ascii=False),
            created_at=now,
        ))
        record_form_event(db, form, user.id, "certificate_scan_uploaded", form.status, form.status, f"Загружен скан авторской справки, версия {certificate.version}")
        db.commit()
    except Exception:
        db.rollback()
        if path:
            path.unlink(missing_ok=True)
        raise
    db.refresh(certificate)
    return serialize_certificate(db, certificate)


@app.post('/secretary/forms/{form_id}/certificate/{certificate_id}/check', response_model=AuthorCertificateResponse, tags=['Secretary'], summary='Зафиксировать ручную сверку оригинала, названия и подписей')
def check_author_certificate(form_id: int, certificate_id: int, data: CertificateCheckRequest, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary')),):
    form = secretary_visible_forms(db.query(Form)).filter_by(id=form_id).with_for_update(of=Form).first()
    if not form or (form.status == FormStatus.ARCHIVED and db.query(FormEvent.id).filter_by(
            form_id=form_id, action="withdrawn").first()):
        raise HTTPException(404, "Заявка не найдена")
    certificate = db.query(AuthorCertificate).filter(AuthorCertificate.id == certificate_id, AuthorCertificate.form_id == form_id,).first()
    if certificate is None:
        raise HTTPException(404, "Авторская справка не найдена")
    if certificate.scan_file_id is None:
        raise HTTPException(409, "Сначала загрузите скан подписанной справки")
    details = {
        "original_matches": data.original_matches,
        "title_matches": data.title_matches,
        "signatures_present": data.signatures_present,
        "comment": data.comment,
        "check_type": "manual",
    }
    db.add(CertificateAudit(
        certificate_id=certificate.id,
        actor_id=user.id,
        event="manual_check",
        details=json.dumps(details, ensure_ascii=False),
    ))
    record_form_event(db, form, user.id, "certificate_checked", form.status, form.status,
                      data.comment or "Выполнена ручная сверка оригинала, названия и подписей")
    db.commit()
    db.refresh(certificate)
    return serialize_certificate(db, certificate)


def has_critical_deadline(form: Form, today: date) -> bool:
    if form.status in (FormStatus.APPROVED, FormStatus.ARCHIVED):
        return False
    target_date = form.first_disclosure_date or form.publication_date
    days_left = working_days_between(today, target_date) if target_date else 0
    return days_left <= 15


@app.get('/secretary/forms', response_model=list[FormResponse], tags=['Secretary'], summary='Реестр заявок секретаря')
def secretary_forms(status_filter: FormStatus | None = Query(default=None, alias='status'), critical_only: bool = False, search: str | None = None, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    query = secretary_visible_forms(load_form_query(db))
    if status_filter is not None:
        query = query.filter(Form.status == status_filter)
    today = date.today()
    candidates = query.all()
    for item in candidates:
        critical = has_critical_deadline(item, today)
        if item.is_critical != critical:
            item.is_critical = critical
            if critical and item.critical_since is None:
                item.critical_since = datetime.now(timezone.utc)
    db.commit()
    if critical_only:
        query = query.filter(Form.is_critical.is_(True))
    if search:
        pattern = f"%{search.strip()}%"
        query = query.join(User, Form.author_id == User.id).filter(or_(User.full_name.ilike(pattern), Form.title.ilike(pattern), Form.publication_place.ilike(pattern),))
    forms = query.order_by(Form.is_critical.desc(), Form.created_at.asc()).all()
    return [serialize_form(db, item, include_history=False) for item in forms]


def intake_context(db: Session, form: Form):
    submissions = db.query(FormEvent.id).filter(
        FormEvent.form_id == form.id, FormEvent.action.in_(("submitted", "resubmitted"))
    ).order_by(FormEvent.id).all()
    certificate = db.query(AuthorCertificate).filter_by(form_id=form.id).order_by(
        AuthorCertificate.version.desc()).first()
    return submissions, certificate


ROUTE_EVENTS = {"route_a": "А", "route_b": "Б"}


def route_event(field: Field) -> str:
    route = getattr(field, "route", None)
    if route in ("А", "Б"):
        return "route_a" if route == "А" else "route_b"
    name = " ".join(field.name.casefold().split())
    return "route_a" if name == "математическая робототехника" else "route_b"


def latest_event_id(db: Session, form_id: int):
    return db.query(FormEvent.id).filter_by(form_id=form_id).order_by(FormEvent.id.desc()).limit(1).scalar()


def confirmed_route(db: Session, form: Form):
    event = db.query(FormEvent.action).filter(
        FormEvent.form_id == form.id,
        FormEvent.action.in_([*ROUTE_EVENTS, "returned", "submitted", "resubmitted"])
    ).order_by(FormEvent.id.desc()).first()
    return ROUTE_EVENTS.get(event.action) if event else None


@app.post('/secretary/forms/{form_id}/route', response_model=SecretaryCard, tags=['Secretary'])
def select_route(form_id: int, data: RouteSelection, db: Session = Depends(get_db),
                 user: User = Depends(require_role('IECC_secretary'))):
    form = db.query(Form).filter_by(id=form_id).with_for_update(of=Form).first()
    if not form or form.status in (FormStatus.DRAFT, FormStatus.REJECTED):
        raise HTTPException(404, "Заявка не найдена")
    if form.status != FormStatus.ACCEPTED or latest_event_id(db, form_id) != data.event_id:
        raise HTTPException(409, "Состояние заявки изменилось. Обновите карточку")
    field = db.query(Field).filter_by(id=data.field_id, is_active=True).with_for_update(read=True).first()
    if not field:
        raise HTTPException(422, "Выберите действующее направление")
    action = route_event(field)
    if form.field_id != field.id or confirmed_route(db, form) != ROUTE_EVENTS[action]:
        form.field = field
        form.field_name_snapshot = field.name
        form.field_route_snapshot = field.route
        form.updated_at = datetime.now(timezone.utc)
        record_form_event(db, form, user.id, action, form.status, form.status, field.name)
        db.commit()
    return secretary_form_detail(form_id, db, user)


@app.get('/secretary/forms/{form_id}', response_model=SecretaryCard, tags=['Secretary'])
def secretary_form_detail(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = secretary_visible_forms(db.query(Form)).filter_by(id=form_id).with_for_update(read=True, of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    submissions, cert = intake_context(db, form)
    inspections = db.query(CertificateAudit).join(AuthorCertificate).filter(
        AuthorCertificate.form_id == form.id, CertificateAudit.event == "intake"
    ).order_by(CertificateAudit.id).all()
    fields = db.query(Field).filter_by(is_active=True).order_by(Field.name).all() if form.status == FormStatus.ACCEPTED else []
    opinions = db.execute(text("""
        SELECT o.assignment_id, o.version, o.recorded_at, o.opinion FROM opinion_records o
        JOIN form_assignments a ON a.id=o.assignment_id AND a.status='completed'
        WHERE o.form_id = :fid AND o.confirmed AND a.submission_version=:version
        ORDER BY o.recorded_at, o.assignment_id
    """), {"fid": form.id, "version": submission_version(db, form.id)}).mappings()
    documents = {}
    for row in review_documents.secretary_documents(db, form.id, submission_version(db, form.id)):
        documents.setdefault(row["assignment_id"], []).append({
            "id": row["object_id"], "filename": row["filename"],
        })
    drafts = db.query(FinalConclusion).filter_by(form_id=form.id, status=ConclusionStatus.DRAFT.value
        ).order_by(FinalConclusion.version.desc()).all()
    route = confirmed_route(db, form)
    selection = commission_selection(db, form)
    confirmed = selection and form.status == FormStatus.ACCEPTED and route == selection["route"]
    return dict(serialize_form(db, form, author_details=True), version=len(submissions),
                replacements=replacement_options(db, form) if form.status == FormStatus.UNDER_REVIEW else [],
                repeat_group=repeat_group(db, form, selection),
                previous_opinions=conclusions.previous_opinions(db, form.id),
                review_documents=[dict(id=str(row.object_id), filename=row.filename, expert=row.expert)
                                  for row in review_documents.confirmed_documents(db, form.id)]
                                  if form.status == FormStatus.AWAITING_APPROVEMENT else [],
                edition=conclusions.current_edition(db, form.id),
                conclusion_proposal=conclusions.proposal(db, form),
                external_review=external_review.latest_events(db, form.id),
                is_critical=has_critical_deadline(form, date.today()),
                opinions=[dict(row, documents=documents.get(row["assignment_id"], [])) for row in opinions],
                conclusion_drafts=[dict(version=d.version, content=d.content) for d in drafts],
                selection=selection if confirmed else None,
                group_preview=None if confirmed else selection,
                assigned_group=assigned_group(db, form.id),
                route=route, event_id=latest_event_id(db, form.id),
                active_fields=[dict(id=f.id, name=f.name, code=f.code) for f in fields],
                submission_id=submissions[-1].id if submissions else None,
                certificate=serialize_certificate(db, cert) if cert else None,
                inspections=[dict(json.loads(row.details), at=row.created_at, by=row.actor_id)
                             for row in inspections])


def inspect_submission(db: Session, form_id: int, data: IntakeCheck | None, user: User, accept: bool):
    form = db.query(Form).filter(Form.id == form_id).with_for_update(of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if accept and form.status in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK):
        repeat = repeat_group(db, form, commission_selection(db, form))
        if repeat:
            if repeat["issue"]:
                raise HTTPException(409, repeat["issue"] + ". Обратитесь к администратору.")
            return start_review(form_id, StartReview(
                field_id=form.field_id, event_id=latest_event_id(db, form_id),
                expert_ids=[m["id"] for m in repeat["members"]],
                chair_id=repeat["chair_id"], inspection=data,
            ), db, user)
    apply_inspection(db, form, data, user, accept)
    db.commit()
    return secretary_form_detail(form_id, db, user)


def apply_inspection(db: Session, form: Form, data: IntakeCheck | None, user: User, accept: bool):
    if form.status not in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK):
        raise HTTPException(409, "Заявка уже не на проверке")
    submissions, cert = intake_context(db, form)
    if not data or not submissions or not cert or cert.id != data.certificate_id or submissions[-1].id != data.submission_id:
        raise HTTPException(409, "Обновите карточку и проверьте текущий комплект")
    required = {"word", "scan", "title", "format", "people", "affiliation"}
    foreign = not is_russian_language(form.language)
    if foreign:
        required.add("abstract")
    if cert.all_authors_are_students:
        required.add("students")
    if data.marks.keys() - required:
        raise HTTPException(422, "Неизвестный пункт проверки")
    if accept:
        files = db.query(StoredFile).filter(StoredFile.id.in_(form.files_id or []),
                                            StoredFile.uploaded_by == form.author_id).all()
        kinds = {item.type for item in files}
        if (not form.submitted_at or not cert.signed_at or not cert.scan_file_id
                or cert.signed_by != form.author_id or cert.title.strip() != (form.title or "").strip()
                or cert.material_type != form.type or cert.print_sheets != form.print_sheets
                or len(files) != len(set(form.files_id or [])) or FileType.MATERIAL not in kinds
                or (foreign and (FileType.ABSTRACT not in kinds or not (cert.russian_title or "").strip()))
                or not all(data.marks.get(key) for key in required)):
            raise HTTPException(409, "Проверьте комплект документов и заполните чек-лист")
    db.add(CertificateAudit(certificate_id=cert.id, actor_id=user.id, event="intake",
                            details=json.dumps(dict(data.model_dump(), version=len(submissions)), ensure_ascii=False)))
    old = form.status
    if accept:
        form.status = FormStatus.ACCEPTED
    form.updated_at = datetime.now(timezone.utc)
    record_form_event(db, form, user.id, "accepted" if accept else "certificate_checked", old, form.status)


@app.post('/secretary/forms/{form_id}/inspection', response_model=SecretaryCard, tags=['Secretary'])
def save_inspection(form_id: int, data: IntakeCheck, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    return inspect_submission(db, form_id, data, user, False)


@app.post('/secretary/forms/{form_id}/accept', response_model=SecretaryCard, tags=['Secretary'])
def accept_form(form_id: int, data: IntakeCheck | None = None, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    return inspect_submission(db, form_id, data, user, True)


@app.post('/secretary/forms/{form_id}/return', response_model=FormResponse, tags=['Secretary'], summary='Вернуть заявку автору с причиной')
def return_form(form_id: int, data: ReturnRequest, request: Request, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = load_form_query(db).filter(Form.id == form_id).with_for_update(of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if form.status not in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK, FormStatus.ACCEPTED,
                           FormStatus.AWAITING_APPROVEMENT):
        raise HTTPException(409, "Текущий статус не допускает возврат")
    if form.status == FormStatus.AWAITING_APPROVEMENT and conclusions.current_edition(db, form.id):
        raise HTTPException(409, "Заключение уже зарегистрировано")
    if latest_event_id(db, form_id) != data.event_id:
        raise HTTPException(409, "Подача изменилась. Обновите заявку и проверьте замечания.")
    if data.share_documents and form.status != FormStatus.AWAITING_APPROVEMENT:
        raise HTTPException(409, "Передача замечаний доступна только после экспертизы")
    if data.reason_id is not None:
        selected_reason = (db.query(ReturnReason).filter(ReturnReason.id == data.reason_id, ReturnReason.is_active.is_(True)).first())
        if selected_reason is None:
            raise HTTPException(422, "Указанная причина возврата не найдена или неактивна")
    old_status = form.status
    returned = FormReturn(form_id=form.id, secretary_id=user.id, reason_id=data.reason_id, reason=data.reason)
    db.add(returned)
    db.flush()
    if old_status == FormStatus.AWAITING_APPROVEMENT:
        version = submission_version(db, form_id)
        assignments = db.query(FormAssignment).filter_by(form_id=form.id, submission_version=version).filter(
            FormAssignment.status.in_((AssignmentStatus.ACTIVE, AssignmentStatus.COMPLETED)))
        if not assignments.first() or assignments.filter(FormAssignment.status != AssignmentStatus.COMPLETED).first():
            raise HTTPException(409, "Текущая экспертиза не завершена")
        if data.share_documents:
            returned.legacy_reviews_without_pdf = review_documents.publish_documents(db, form.id, returned.id)
        assignments.update(
            {FormAssignment.status: AssignmentStatus.REPLACED})
        db.query(FinalConclusion).filter_by(form_id=form.id, status=ConclusionStatus.DRAFT.value).update(
            {FinalConclusion.status: ConclusionStatus.REJECTED.value, FinalConclusion.rejection_reason: data.reason})
    form.status = FormStatus.REJECTED
    form.updated_at = datetime.now(timezone.utc)
    record_form_event(db, form, user.id, "returned", old_status, FormStatus.REJECTED, data.reason)
    record_audit(db, "form_returned", user.id, object_type="form", object_id=form.id,
                 request=request, details={"from_status": old_status.value,
                                           "to_status": FormStatus.REJECTED.value,
                                           "reason_id": data.reason_id})
    db.commit()
    form = load_form_query(db).filter(Form.id == form_id).first()
    return serialize_form(db, form)


def commission_limits(route: str, db: Session | None = None) -> tuple[int, int]:
    # Respect deployment defaults until an administrator explicitly sets this route.
    if db is not None:
        setting = db.query(CommissionSetting).filter_by(route=route).with_for_update(read=True).first()
        if setting and setting.configured:
            return setting.minimum, setting.quorum
    prefix = {"А": "COMMISSION_A", "Б": "COMMISSION_B"}[route]
    try:
        minimum = int(os.getenv(prefix + "_MINIMUM", "3"))
        quorum = int(os.getenv(prefix + "_QUORUM", "2"))
        if 1 <= quorum <= minimum:
            return minimum, quorum
    except ValueError:
        pass
    raise HTTPException(503, "Проверьте настройки состава и кворума комиссии")


def conflict_names(db: Session, form: Form):
    def normalized_name(value):
        return " ".join((value or "").casefold().split())

    coauthors = db.query(Coauthor).filter(Coauthor.id.in_(form.coauthors_id or [])).all()
    excluded_names = {normalized_name(form.author.full_name), normalized_name(form.editor)}
    excluded_names.update(normalized_name(coauthor.full_name) for coauthor in coauthors)
    excluded_names.discard("")
    return excluded_names


def conflicted(item: Expert, author_id: int, names: set[str]):
    return item.user_id == author_id or any(
        " ".join(name.casefold().split()) in names for name in (item.full_name, item.user.full_name)
    )


def submission_version(db: Session, form_id: int) -> int:
    return db.execute(text("SELECT coalesce(max(version),0) FROM form_submissions WHERE form_id=:fid"),
                      {"fid": form_id}).scalar_one()


def repeat_group(db: Session, form: Form, selection: dict | None):
    """The last reviewed submission survives any number of further intake returns."""
    if form.status not in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK, FormStatus.ACCEPTED):
        return None
    members = db.execute(text("""
        SELECT a.expert_id AS id, u.full_name AS name, e.user_id=h.user_id AS chair,
               a.submission_version, c.route
        FROM form_assignments a JOIN experts e ON e.id=a.expert_id
        LEFT JOIN users u ON u.id=e.user_id
        LEFT JOIN form_commissions c ON c.form_id=a.form_id AND c.submission_version=a.submission_version
        LEFT JOIN chair_authority_events h ON h.id=c.chair_authority_id
        WHERE a.form_id=:fid AND a.status='replaced' AND a.submission_version IS NOT DISTINCT FROM (
            SELECT max(submission_version) FROM form_assignments WHERE form_id=:fid AND status='replaced')
        ORDER BY a.id
    """), dict(fid=form.id)).mappings().all()
    if not members:
        return None
    candidates = {c["id"]: c for c in selection["candidates"]} if selection else {}
    chair = next((m.id for m in members if m.chair), None)
    unavailable = [m.name or str(m.id) for m in members if m.id not in candidates]
    issue = None
    if not selection or members[0].route != selection["route"]:
        issue = "Проверьте направление и маршрут предыдущей комиссии"
    elif unavailable:
        issue = "Нет доступа, специализации или доступности у участников: " + ", ".join(unavailable)
    elif not candidates.get(chair, {}).get("chair"):
        issue = "У председателя нет действующих полномочий"
    elif len(members) < selection["minimum"]:
        issue = "Прежний состав меньше действующего минимума"
    return dict(submission_version=members[0].submission_version, chair_id=chair, issue=issue,
                members=[dict(id=m.id, name=m.name, chair=bool(m.chair)) for m in members])


def assigned_group(db: Session, form_id: int):
    rows = db.execute(text("""
        SELECT e.id, u.full_name AS name, e.user_id = a.user_id AS chair,
               m.status = 'completed' AS completed
        FROM form_commissions c
        JOIN chair_authority_events a ON a.id = c.chair_authority_id
        JOIN form_assignments m ON m.form_id = c.form_id AND m.submission_version=c.submission_version
        JOIN experts e ON e.id = m.expert_id
        JOIN users u ON u.id = e.user_id
        WHERE c.form_id = :fid AND m.status IN ('active', 'completed')
          AND c.submission_version = coalesce((SELECT max(version) FROM form_submissions WHERE form_id=:fid), 0)
        ORDER BY chair DESC, u.full_name, e.id
    """), {"fid": form_id}).mappings()
    return [dict(row) for row in rows]


def commission_selection(db: Session, form: Form, *, changing=False):
    if ((not changing and form.status not in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK, FormStatus.ACCEPTED))
            or not form.field or not form.field.is_active):
        return None
    route = ROUTE_EVENTS[route_event(form.field)]
    minimum, quorum = commission_limits(route, db)
    excluded = conflict_names(db, form)
    chairs = set(db.execute(text("""
        SELECT user_id FROM (
            SELECT DISTINCT ON (user_id) user_id, enabled FROM chair_authority_events
            ORDER BY user_id, id DESC
        ) current_grants WHERE enabled
    """)).scalars())
    rows = (db.query(Expert).join(Expert.user).join(User.role).options(joinedload(Expert.user))
            .filter(Expert.fields.any(form.field_id), User.status == UserStatus.ACTIVE, Role.code == "expert")
            .all())
    today = date.today()
    substitutes = {e.substitute for e in rows if expert_availability.administrative_absence(e, today)}
    loads = dict(db.query(FormAssignment.expert_id, func.count(FormAssignment.id)).filter(
        FormAssignment.status == AssignmentStatus.ACTIVE,
        FormAssignment.expert_id.in_([e.id for e in rows])
    ).group_by(FormAssignment.expert_id).all())
    candidates = [dict(id=e.id, name=e.user.full_name, chair=e.user_id in chairs,
                       substitute=e.id in substitutes, load=loads.get(e.id, 0),
                       accepts_urgent=e.accepts_urgent, reserve_only=e.reserve_only)
                  for e in rows if expert_availability.available_for_assignment(e, today)
                  and not conflicted(e, form.author_id, excluded)]
    urgent = has_critical_deadline(form, today)
    candidates.sort(key=lambda candidate: expert_availability.ranking_key(candidate, urgent))
    for rank, candidate in enumerate(candidates, 1):
        candidate["rank"] = rank
    return dict(route=route, minimum=minimum, quorum=quorum, candidates=candidates)


def replacement_options(db, form):
    selection = commission_selection(db, form, changing=True)
    current = {row["id"] for row in assigned_group(db, form.id)}
    return [row for row in selection["candidates"] if row["id"] not in current] if selection else []


@app.post('/secretary/forms/{form_id}/members', tags=['Secretary'])
def change_member(form_id: int, data: ChangeMember, db: Session = Depends(get_db),
                  user: User = Depends(require_role('IECC_secretary'))):
    form = conclusions.lock_form(db, form_id)
    if form.status != FormStatus.UNDER_REVIEW or latest_event_id(db, form_id) != data.event_id:
        raise HTTPException(409, "Состав комиссии изменился. Обновите заявку")
    if len(data.reason.strip()) < 3:
        raise HTTPException(422, "Укажите основание изменения состава")
    version = submission_version(db, form_id)
    members = assigned_group(db, form_id)
    if not members:
        raise HTTPException(409, "Не подтверждён состав комиссии")
    incoming = db.query(Expert).filter_by(id=data.incoming).with_for_update().first()
    if not incoming:
        raise HTTPException(404, "Эксперт не найден")
    db.query(User).filter_by(id=incoming.user_id).with_for_update(read=True).one()
    if not any(row["id"] == incoming.id for row in replacement_options(db, form)):
        raise HTTPException(409, "Эксперт недоступен, уже назначен или имеет конфликт интересов")
    if data.outgoing is not None:
        outgoing = next((row for row in members if row["id"] == data.outgoing), None)
        if not outgoing or outgoing["chair"] or outgoing["completed"]:
            raise HTTPException(409, "Можно заменить только участника без подписанного мнения, кроме председателя")
        previous = db.query(FormAssignment).filter_by(form_id=form_id, submission_version=version,
            expert_id=data.outgoing, status=AssignmentStatus.ACTIVE).with_for_update().one()
        previous.status = AssignmentStatus.CANCELLED
    db.add(FormAssignment(form_id=form_id, submission_version=version, expert_id=incoming.id, assigned_by=user.id))
    form.updated_at = datetime.now(timezone.utc)
    record_form_event(db, form, user.id, 'commission_changed', form.status, form.status)
    record_audit(db, 'commission_members_updated', user.id, object_type='form', object_id=form.id,
                 details=dict(version=version, outgoing=data.outgoing, incoming=data.incoming))
    db.flush()
    db.execute(text("""INSERT INTO commission_changes(form_id, submission_version, actor_id, outgoing, incoming, reason)
                       VALUES (:fid,:v,:actor,:outgoing,:incoming,:reason)"""),
               dict(fid=form_id, v=version, actor=user.id, outgoing=data.outgoing, incoming=data.incoming,
                    reason=data.reason.strip()))
    db.commit()
    return {"form_id": form_id}


@app.post('/secretary/forms/{form_id}/start', response_model=SecretaryCard, tags=['Secretary'])
def start_review(form_id: int, data: StartReview, db: Session = Depends(get_db),
                 user: User = Depends(require_role('IECC_secretary'))):
    form = secretary_visible_forms(db.query(Form)).filter_by(id=form_id).with_for_update(of=Form).first()
    if not form:
        raise HTTPException(404, "Заявка не найдена")
    if form.field_id != data.field_id or latest_event_id(db, form_id) != data.event_id:
        raise HTTPException(409, "Заявка изменилась. Обновите карточку перед назначением")
    field = db.query(Field).filter_by(id=data.field_id, is_active=True).with_for_update(read=True).first()
    if not field:
        raise HTTPException(409, "Направление отключено. Обновите карточку заявки")
    if form.status == FormStatus.ACCEPTED:
        if data.inspection is not None:
            raise HTTPException(409, "Заявка уже принята. Обновите карточку")
    else:
        apply_inspection(db, form, data.inspection, user, True)
        db.flush()
    action = route_event(field)
    if confirmed_route(db, form) != ROUTE_EVENTS[action]:
        record_form_event(db, form, user.id, action, form.status, form.status, field.name)
        db.flush()
    # The form stays locked until all eligibility checks and assignments succeed.
    assign_experts(form_id, data.model_copy(update={"event_id": latest_event_id(db, form_id)}), db, user)
    return secretary_form_detail(form_id, db, user)


@app.post('/secretary/forms/{form_id}/assign', tags=['Secretary'], summary='Назначить экспертов')
def assign_experts(form_id: int, data: AssignExperts, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = db.query(Form).filter(Form.id == form_id).with_for_update(of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    expert_ids = data.expert_ids
    if form.status == FormStatus.UNDER_REVIEW:
        active_ids = {
            row.expert_id for row in db.query(FormAssignment.expert_id).filter(
                FormAssignment.form_id == form_id, FormAssignment.status == AssignmentStatus.ACTIVE
            )
        }
        previous_chair = db.execute(text("""
            SELECT e.id FROM form_commissions c JOIN chair_authority_events a ON a.id = c.chair_authority_id
            JOIN experts e ON e.user_id = a.user_id WHERE c.form_id = :fid AND c.submission_version=
                coalesce((SELECT max(version) FROM form_submissions WHERE form_id=:fid), 0)
        """), {"fid": form_id}).scalar()
        if active_ids == set(expert_ids) and previous_chair == data.chair_id:
            return {"form_id": form_id, "assigned_expert_ids": expert_ids}
        raise HTTPException(409, "Изменение состава требует отдельного решения")
    if form.status != FormStatus.ACCEPTED:
        raise HTTPException(409, "Экспертизу можно начать только после приёма заявки")
    previous = repeat_group(db, form, commission_selection(db, form))
    if previous:
        if previous["issue"]:
            raise HTTPException(409, previous["issue"])
        if (previous["chair_id"] != data.chair_id or
                {m["id"] for m in previous["members"]} != set(expert_ids)):
            raise HTTPException(409, "Повторную экспертизу проводит ранее назначенная комиссия")
    field = db.query(Field).filter_by(id=form.field_id, is_active=True).with_for_update(read=True).first()
    if not field or confirmed_route(db, form) != ROUTE_EVENTS[route_event(field)]:
        raise HTTPException(409, "Сначала подтвердите актуальное направление и маршрут")
    experts = (db.query(Expert).filter(Expert.id.in_(expert_ids)).order_by(Expert.id)
               .with_for_update(read=True, of=Expert).all())
    if len(experts) != len(expert_ids):
        raise HTTPException(422, "Один или несколько экспертов не найдены")
    if any(field.id not in (item.fields or []) for item in experts):
        raise HTTPException(409, "Специализация эксперта не соответствует направлению заявки")
    # Keep account status and role stable until the assignments commit.
    db.query(User).filter(User.id.in_([item.user_id for item in experts])).order_by(
        User.id).with_for_update(read=True, of=User).populate_existing().all()
    today = date.today()
    if any(not expert_availability.available_for_assignment(item, today) or item.user is None
           or item.user.status != UserStatus.ACTIVE or item.user.role is None
           or item.user.role.code != "expert" for item in experts):
        raise HTTPException(409, "Назначать можно только доступных экспертов с активной учётной записью")

    excluded = conflict_names(db, form)
    if any(conflicted(item, form.author_id, excluded) for item in experts):
        raise HTTPException(409, "Нельзя назначить автора, соавтора или редактора")

    route = ROUTE_EVENTS[route_event(field)]
    minimum, quorum = commission_limits(route, db)
    if len(experts) < minimum:
        raise HTTPException(409, f"Для маршрута {route} требуется минимум {minimum} экспертов")
    if latest_event_id(db, form_id) != data.event_id:
        raise HTTPException(409, "Обновите карточку перед назначением")
    chair = next((e for e in experts if e.id == data.chair_id), None)
    if not chair:
        raise HTTPException(409, "Выберите председателя из состава комиссии")
    authority_id, enabled = chair_state(db, chair.user_id)
    if not enabled:
        raise HTTPException(409, "У эксперта нет полномочий председателя")
    db.execute(text("""
        INSERT INTO form_commissions(form_id, chair_authority_id, assigned_by, route, minimum, quorum, submission_version)
        VALUES (:fid, :grant_id, :actor, :route, :minimum, :quorum,
                coalesce((SELECT max(version) FROM form_submissions WHERE form_id=:fid), 0))
    """), dict(fid=form_id, grant_id=authority_id, actor=user.id, route=route, minimum=minimum, quorum=quorum))
    version = submission_version(db, form_id)
    for expert in experts:
        db.add(FormAssignment(form_id=form_id, expert_id=expert.id, assigned_by=user.id,
                              submission_version=version))
    old_status = form.status
    form.status = FormStatus.UNDER_REVIEW
    form.updated_at = datetime.now(timezone.utc)
    record_form_event(db, form, user.id, "experts_assigned", old_status, FormStatus.UNDER_REVIEW,
                      f"Маршрут {route}. Назначено {len(experts)}, минимум {minimum}, кворум {quorum}.")
    db.commit()
    return {"form_id": form_id, "assigned_expert_ids": expert_ids}


@app.get('/expert/assignments', tags=['Expert'], summary='Назначенные мне заявки')
def expert_assignments(db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    expert = db.query(Expert).filter(Expert.user_id == user.id).first()
    if expert is None:
        raise HTTPException(403, "Для пользователя не создан профиль эксперта")
    rows = db.execute(text("""
        SELECT m.id AS assignment_id, m.form_id, m.assigned_at, m.status, r.status AS review_status,
               f.title, u.full_name AS author_name, f.publication_date, f.first_disclosure_date, m.submission_version,
               coalesce(a.user_id = :uid, false) AS is_chair
        FROM form_assignments m JOIN forms f ON f.id=m.form_id
        JOIN users u ON u.id=f.author_id
        LEFT JOIN expert_reviews r ON r.assignment_id=m.id
        LEFT JOIN form_commissions c ON c.form_id=f.id AND c.submission_version=coalesce((
            SELECT max(version) FROM form_submissions WHERE form_id=f.id
        ), 0)
        LEFT JOIN chair_authority_events a ON a.id=c.chair_authority_id
        WHERE m.expert_id=:eid AND m.status='active' AND f.status='under_review' AND f.deleted_at IS NULL
        ORDER BY coalesce(f.first_disclosure_date, f.publication_date) NULLS LAST, m.id
    """), dict(eid=expert.id, uid=user.id)).mappings()
    return [dict(row) for row in rows]

@app.get('/expert/assignments/{assignment_id}', tags=['Expert'], summary='Карточка назначенной заявки и материалы')
def expert_assignment_detail(assignment_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    assignment = get_expert_assignment(db, user.id, assignment_id)
    form = load_form_query(db).filter(Form.id == assignment.form_id).first()
    review = assignment.review
    draft = None
    if review and review.status == ReviewStatus.DRAFT:
        previous = db.execute(text("""
            SELECT opinion FROM opinion_records WHERE assignment_id=:aid AND actor_id=:uid AND NOT confirmed
            ORDER BY version DESC LIMIT 1
        """), {"aid": assignment.id, "uid": user.id}).scalar() or {}
        draft = dict(decision=previous.get("decision", ""), missing=previous.get("missing", ""),
                     option_ids=sorted(item.option_id for item in review.options),
                     reason=review.reason, updated_at=review.updated_at.astimezone(timezone.utc))
    card = serialize_form(db, form, author_details=True)
    # Private author contact details stay with the secretary.
    card.pop("contact", None)
    card.pop("invalidated_through", None)
    chair = any(m["id"] == assignment.expert_id and m["chair"] for m in assigned_group(db, form.id))
    return {"assignment_id": assignment.id, "form": card, "review_draft": draft, "is_chair": chair,
            "previous_opinions": conclusions.previous_opinions(db, form.id, user.id),
            "submission_version": assignment.submission_version,
            "document_versions": review_documents.latest_versions(db, assignment.id)}

@app.put('/expert/assignments/{assignment_id}/review', tags=['Expert'], summary='Сохранить или отправить экспертное мнение')
def save_review(assignment_id: int, data: ReviewSave, db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    assignment = get_expert_assignment(db, user.id, assignment_id)
    # Serialize review submissions and the final stage transition per form.
    form = db.query(Form).filter(Form.id == assignment.form_id).with_for_update(of=Form).first()
    if form is None or form.status != FormStatus.UNDER_REVIEW:
        raise HTTPException(409, "Заявка не находится на экспертизе")
    db.refresh(assignment)
    if (assignment.status != AssignmentStatus.ACTIVE
            or assignment.submission_version != submission_version(db, form.id)):
        raise HTTPException(404, "Назначенная заявка не найдена")
    review = assignment.review
    if "expected_updated_at" in data.model_fields_set and data.expected_updated_at != (
        review.updated_at if review else None
    ):
        raise HTTPException(409, "Черновик изменён в другой вкладке. Скопируйте свой текст и откройте назначение заново")
    if review is None:
        review = ExpertReview(assignment_id=assignment.id)
        db.add(review)
        db.flush()
    if review.status == ReviewStatus.SUBMITTED:
        raise HTTPException(409, "Заключение уже отправлено")
    option_ids = list(dict.fromkeys(data.option_ids))
    options = (db.query(ReviewOption).filter(ReviewOption.id.in_(option_ids), ReviewOption.is_active.is_(True)).order_by(ReviewOption.id).with_for_update(read=True).all() if option_ids else [])
    if len(options) != len(option_ids):
        raise HTTPException(422, "Некорректные пункты чек-листа")
    wording = {item.code: item.label + (" — " + item.description if item.description else "") for item in options}
    if data.submit:
        error = confirmation_error(set(wording), data)
        if error:
            raise HTTPException(422, error)
        if "expected_updated_at" not in data.model_fields_set or data.wording != wording:
            raise HTTPException(409, "Формулировки изменились. Обновите назначение и проверьте мнение")
        if not data.document_confirmed:
            raise HTTPException(422, "Подтвердите проверку разметки документа")
        material_ids = set(db.scalars(db.query(StoredFile.id).filter(
            StoredFile.id.in_(form.files_id or []), StoredFile.uploaded_by == form.author_id,
            StoredFile.type == FileType.MATERIAL).statement).all())
        latest = review_documents.latest_versions(db, assignment.id)
        if not material_ids.issubset(latest):
            raise HTTPException(422, "Сохраните PDF каждого материала перед отправкой мнения")
        if data.document_versions != latest:
            raise HTTPException(409, "Версия PDF изменилась. Откройте свежий черновик и подтвердите разметку снова")
        review_documents.assert_latest_available(db, assignment.id)
    review.options.clear()
    review.options.extend(ExpertReviewOption(option_id=item.id) for item in options)
    review.reason = data.reason
    review.updated_at = datetime.now(timezone.utc)
    record = dict(author=user.full_name, wording=wording, decision=data.decision,
                  reason=(data.reason or "").strip(), missing=data.missing.strip() if "Ж" in wording else "")
    version = db.execute(text("""
        INSERT INTO opinion_records(assignment_id, form_id, actor_id, version, recorded_at, confirmed, opinion)
        SELECT :aid, :fid, :uid, coalesce(max(version), 0)+1, :at, :confirmed, CAST(:body AS jsonb)
        FROM opinion_records WHERE assignment_id=:aid RETURNING version
    """), dict(aid=assignment.id, fid=form.id, uid=user.id, at=review.updated_at,
               confirmed=data.submit, body=json.dumps(record))).scalar_one()
    if data.submit:
        for source_file_id, pdf_version in data.document_versions.items():
            db.execute(text("""
                UPDATE review_document_versions SET opinion_version=:opinion
                WHERE assignment_id=:assignment AND source_file_id=:file AND version=:version
            """), dict(opinion=version, assignment=assignment.id, file=source_file_id, version=pdf_version))
        review.status = ReviewStatus.SUBMITTED
        review.submitted_at = datetime.now(timezone.utc)
        assignment.status = AssignmentStatus.COMPLETED
        db.flush()
        pending_assignments = db.query(FormAssignment.id).filter_by(
            form_id=form.id, submission_version=assignment.submission_version, status=AssignmentStatus.ACTIVE
        ).count()
        if pending_assignments == 0:
            form.status = FormStatus.AWAITING_APPROVEMENT
            form.updated_at = datetime.now(timezone.utc)
            record_form_event(db, form, user.id, "external_reviews_completed",
                              FormStatus.UNDER_REVIEW, FormStatus.AWAITING_APPROVEMENT)
    updated_at = review.updated_at
    db.commit()
    return {"version": version, "updated_at": updated_at, "id": review.id, "assignment_id": assignment.id, "option_ids": option_ids, "reason": review.reason, "status": review.status.value}

@app.get('/expert/review-options', tags=['Expert'], summary='Доступные пункты экспертного чек-листа')
def review_options(db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    options = (db.query(ReviewOption).filter(ReviewOption.is_active.is_(True)).order_by(ReviewOption.sort_order).all())
    return [{"id": item.id, "code": item.code, "label": item.label, "description": item.description} for item in options]

@app.post('/secretary/forms/{form_id}/conclusion', tags=['Secretary'], summary='Сформировать итоговое заключение')
def create_conclusion(form_id: int, data: ConclusionCreate, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = db.query(Form).filter(Form.id == form_id).with_for_update(of=Form).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if conclusions.current_edition(db, form_id):
        raise HTTPException(409, "Нельзя менять зарегистрированное заключение")
    if form.status != FormStatus.AWAITING_APPROVEMENT:
        raise HTTPException(409, "Черновик ЭЗ доступен после завершения экспертизы")
    # Older clients did not send a revision. Their text cannot be trusted after a new review.
    if data.event_id is not None or db.query(FormAssignment.id).filter_by(
            form_id=form.id, status=AssignmentStatus.REPLACED).first():
        if data.event_id != latest_event_id(db, form.id):
            raise HTTPException(409, "Состав материалов изменился. Обновите заявку и проверьте мнения.")
    assignments = db.query(FormAssignment).options(joinedload(FormAssignment.review)).filter(
        FormAssignment.form_id == form_id,
        FormAssignment.submission_version == submission_version(db, form_id),
        FormAssignment.status.in_((AssignmentStatus.ACTIVE, AssignmentStatus.COMPLETED)),
    ).all()
    if not assignments or any(
        item.status != AssignmentStatus.COMPLETED or item.review is None
        or item.review.status != ReviewStatus.SUBMITTED for item in assignments
    ):
        raise HTTPException(409, "Нужны завершённые мнения назначенных экспертов")
    version = (db.query(func.max(FinalConclusion.version)).filter(
        FinalConclusion.form_id == form_id
    ).scalar() or 0) + 1
    conclusion = FinalConclusion(form_id=form_id, version=version, prepared_by=user.id,
                                 content=data.content, status=ConclusionStatus.DRAFT.value)
    db.add(conclusion)
    db.commit()
    db.refresh(conclusion)
    return {"id": conclusion.id, "form_id": form_id, "version": version, "content": conclusion.content, "status": conclusion.status}

@app.get('/secretary/forms/{form_id}/returns', tags=['Secretary'], summary='История возвратов заявки')
def form_returns(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    get_secretary_form(db, form_id)
    rows = (db.query(FormReturn).filter(FormReturn.form_id == form_id).order_by(FormReturn.created_at.desc()).all())
    return [{"id": item.id, "reason": item.reason, "reason_id": item.reason_id, "created_at": item.created_at, "secretary_id": item.secretary_id} for item in rows]


app.include_router(conclusions.router)
app.include_router(external_review.router)
app.include_router(upload_router)
app.include_router(s3_files_router)
app.include_router(review_documents.router)
app.include_router(expert_availability.router)
app.include_router(material_uploads.router)
