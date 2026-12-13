from datetime import datetime, timezone, timedelta, date
from pathlib import Path
import hashlib, os, uuid
import jwt
from fastapi import FastAPI, Depends, HTTPException, status, UploadFile, File, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session, joinedload
from sqlalchemy import or_
from app.database import get_db
from app.tables import (
    Base, User, Role, UserStatus, Form, 
    FormStatus, Field, Coauthor, StoredFile, 
    FileType, FormReturn, Expert, ExpertStatus, FormAssignment,
    ReturnReason, AssignmentStatus, ReviewOption, ExpertReview, 
    ExpertReviewOption, ReviewStatus, FinalConclusion, ConclusionStatus)
from app.schemes import (
    UserRegister, TokenResponse, RefreshRequest, UserOut, 
    RoleUpdate, UserLogin, UserStatusUpdate, FormDraftCreate, 
    FormDraftUpdate, FormSubmit, FormResponse, FormFileOut, 
    ReturnRequest, AssignExperts, CoauthorOut, ReviewSave, ConclusionCreate)
from app.auth import (
    hash_password, verify_password, create_tokens,
    get_current_user, require_role, SECRET_KEY, ALGORITHM)
from app.dependencies.permissions import get_owned_form, get_expert_assignment

app = FastAPI(title="Auth Service", description="REST API сервис авторизации с JWT (Access/Refresh)", version="1.0.0")
STORAGE_DIR = Path(os.getenv('STORAGE_DIR', '/app/storage'))
STORAGE_DIR.mkdir(parents=True, exist_ok=True)
MAX_FILE_SIZE = 30 * 1024 * 1024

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
def register(data: UserRegister, db: Session = Depends(get_db)):
    existing = db.query(User).filter(User.email == data.email).first()
    if existing:
        raise HTTPException(status_code=409, detail="Пользователь с такой почтой уже существует")
    default_role = db.query(Role).filter(Role.code == "author").first()
    if not default_role:
        raise HTTPException(status_code=500, detail="Начальная роль не назначена")

    user = User(full_name=data.full_name, email=data.email, password_hash=hash_password(data.password), role_id=default_role.id)
    try:
        db.add(user)
        db.commit()
        db.refresh(user)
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
def login(data: UserLogin, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.email == data.email).first()
    if not user or not verify_password(data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Неверная информация")
    if user.status == UserStatus.BLOCKED:
        raise HTTPException(status_code=403, detail="Аккаунт заблокирован")
    if not user.role:
        raise HTTPException(status_code=403, detail="NO_ROLE")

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
        raise HTTPException(status_code=403, detail="Аккаунт заблокирован")
    if not user.role:
        raise HTTPException(status_code=403, detail="NO_ROLE")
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
def update_user_role(user_id: int, data: RoleUpdate, db: Session = Depends(get_db), admin: User = Depends(require_role("admin"))):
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
def update_user_status(user_id: int, data: UserStatusUpdate, db: Session = Depends(get_db), admin: User = Depends(require_role("admin"))):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Пользователь не найден")

    try:
        new_status = UserStatus(data.status)
    except ValueError:
        raise HTTPException(status_code=400, detail="Некорректный статус")
    user.status = new_status
    db.commit()
    db.refresh(user)
    return UserOut(id=user.id, full_name=user.full_name, email=user.email, role=user.role.code if user.role else None)


def serialize_form(form: Form) -> dict:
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
            for item in db.query(StoredFile).filter(StoredFile.id.in_(file_ids)).all()
        }
    coauthors = [coauthors_by_id[item_id] for item_id in coauthor_ids if item_id in coauthors_by_id]
    files = [files_by_id[item_id] for item_id in file_ids if item_id in files_by_id]
    return {
        "id": form.id,
        "author_id": form.author_id,
        "status": form.status.value,
        "type": form.type,
        "language": form.language,
        "direction": form.direction,
        "publication_place": form.publication_place,
        "publication_date": form.publication_date,
        "field_id": form.field_id,
        "field_name": form.field.name if form.field else None,
        "coauthors": [
            CoauthorOut(id=item.id, full_name=item.full_name, organization=item.organization, work_position=item.work_position).model_dump()
            for item in coauthors
        ],
        "files": [
            FormFileOut(id=item.id, name=item.name, type=item.type.value, size=item.size, checksum=item.checksum).model_dump()
            for item in files
        ],
        "created_at": form.created_at,
        "updated_at": form.updated_at,
        "submitted_at": form.submitted_at,
        "is_critical": form.is_critical,
    }

def load_form_query(db):
    return db.query(Form).options(joinedload(Form.field))

def apply_form_data(db: Session, form: Form, data: FormDraftCreate, partial: bool = False) -> None:
    scalar_fields = ("type", "language", "direction", "publication_place", "publication_date")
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
        for item in data.coauthors:
            if item.id is not None:
                coauthor = db.query(Coauthor).filter(Coauthor.id == item.id).first()
                if coauthor is None:
                    raise HTTPException(422, "Соавтор не найден")
            else:
                coauthor = (db.query(Coauthor).filter(Coauthor.full_name == item.full_name, Coauthor.organization == item.organization, Coauthor.work_position == item.work_position).first())
                if coauthor is None:
                    coauthor = Coauthor(full_name=item.full_name, organization=item.organization, work_position=item.work_position)
                    db.add(coauthor)
                    db.flush()
            if coauthor.id not in coauthor_ids:
                coauthor_ids.append(coauthor.id)
        form.coauthors_id = coauthor_ids
    if not partial or "file_ids" in data.model_fields_set:
        file_ids = list(dict.fromkeys(data.file_ids))
        found = (db.query(StoredFile).filter(StoredFile.id.in_(file_ids), StoredFile.uploaded_by == form.author_id).all() if file_ids else [])
        if len(found) != len(file_ids):
            raise HTTPException(422, "Файлы не найдены или принадлежат другому пользователю",)
        form.files_id = file_ids

@app.get("/fields", tags=["Forms"], summary="Список активных направлений")
def list_fields(db: Session = Depends(get_db), user: User = Depends(require_role("author"))):
    return [{"id": item.id, "name": item.name, "code": item.code}
        for item in db.query(Field).filter(Field.is_active.is_(True)).order_by(Field.name).all()]

@app.post('/forms', response_model=FormResponse, status_code=201, tags=['Author'], summary='Создать черновик заявки')
def create_form(data: FormDraftCreate, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = Form(author_id=user.id, status=FormStatus.DRAFT)
    db.add(form)
    db.flush()
    apply_form_data(db, form, data)
    db.commit()
    form = load_form_query(db).filter(Form.id == form.id).first()
    return serialize_form(db, form)

@app.get('/forms', response_model=list[FormResponse], tags=['Author'], summary='Мои заявки')
def my_forms(status_filter: FormStatus | None = Query(default=None, alias='status'), db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    query = load_form_query(db).filter(Form.author_id == user.id)
    if status_filter is not None:
        query = query.filter(Form.status == status_filter)
    forms = query.order_by(Form.created_at.desc()).all()
    return [serialize_form(db, item) for item in forms]

@app.get('/forms/{form_id}', response_model=FormResponse, tags=['Author'], summary='Получить свою заявку')
def get_my_form(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = load_form_query(db).filter(Form.id == form_id, Form.author_id == user.id).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    return serialize_form(db, form)

@app.patch('/forms/{form_id}', response_model=FormResponse, tags=['Author'], summary='Изменить черновик или возвращенную заявку')
def update_form(form_id: int, data: FormDraftUpdate, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = get_owned_form(db, form_id, user.id)
    if form.status not in (FormStatus.DRAFT, FormStatus.REJECTED):
        raise HTTPException(409, "Редактировать можно только черновик или возвращенную заявку")
    apply_form_data(db, form, data, partial=True)
    form.status = FormStatus.DRAFT
    form.updated_at = datetime.now(timezone.utc)
    db.commit()
    form = load_form_query(db).filter(Form.id == form_id).first()
    return serialize_form(db, form)

@app.post('/forms/{form_id}/submit', response_model=FormResponse, tags=['Author'], summary='Отправить заявку секретарю')
def submit_form(form_id: int, data: FormSubmit, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = load_form_query(db).filter(Form.id == form_id, Form.author_id == user.id).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if form.status not in (FormStatus.DRAFT, FormStatus.REJECTED):
        raise HTTPException(409, "Заявка уже отправлена или находится в работе")
    missing = []
    if not form.type:
        missing.append("вид материала")
    if not form.publication_place:
        missing.append("место публикации")
    if not form.publication_date:
        missing.append("дата публикации")
    if not form.field_id:
        missing.append("направление")
    
    file_ids = form.files_id or []
    attached_files = (db.query(StoredFile).filter(StoredFile.id.in_(file_ids)).all() if file_ids else [])
    attached_by_id = {item.id: item for item in attached_files}
    if len(attached_by_id) != len(set(file_ids)):
        missing.append("доступные файлы")
    if not file_ids:
        missing.append("файл материала")
    is_russian = form.language.lower() in ("ru", "русский", "russian")
    if not is_russian and not any(attached_by_id[file_id].type in (FileType.RESEARCH, FileType.THESES) for file_id in file_ids if file_id in attached_by_id):
        missing.append("реферат или тезисы на русском языке")
    if missing:
        raise HTTPException(422, {"message": "Заявка заполнена не полностью", "missing": missing})
    if not data.confirm_completeness:
        raise HTTPException(422, "Подтвердите комплектность заявки")
    working_days = 0
    cursor = date.today()
    while cursor < form.publication_date and working_days < 15:
        cursor += timedelta(days=1)
        if cursor.weekday() < 5:
            working_days += 1
    if working_days < 15:
        raise HTTPException(422, "До даты публикации должно оставаться не менее 15 рабочих дней")
    now = datetime.now(timezone.utc)
    form.status = FormStatus.SUBMITTED
    form.submitted_at = now
    form.updated_at = now
    db.commit()
    form = load_form_query(db).filter(Form.id == form_id).first()
    return serialize_form(db, form)

@app.post('/files', status_code=201, tags=['Author'], summary='Загрузить файл заявки')
async def upload_file(file: UploadFile = File(...), file_type: FileType = Query(..., alias='type'), db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    if not file.filename:
        raise HTTPException(400, "Не указано имя файла")
    content = await file.read(MAX_FILE_SIZE + 1)
    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(413, "Размер файла превышает 30 МБ")
    if not content:
        raise HTTPException(422, "Пустой файл")
    suffix = Path(file.filename).suffix[:20]
    stored_name = f"{uuid.uuid4().hex}{suffix}"
    path = STORAGE_DIR / stored_name
    path.write_bytes(content)
    record = StoredFile(name=Path(file.filename).name, type=file_type, size=len(content), checksum=hashlib.sha256(content).hexdigest(), storage_path=str(path), uploaded_by=user.id,)
    db.add(record)
    try:
        db.commit()
        db.refresh(record)
    except Exception:
        db.rollback()
        path.unlink(missing_ok=True)
        raise
    return {'id': record.id, 'name': record.name, 'type': record.type.value, 'size': record.size, 'checksum': record.checksum}

@app.get('/files/{file_id}', tags=['Files'], summary='Скачать файл (только владелец или назначенный эксперт/секретарь)')
def download_file(file_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    stored_file = db.query(StoredFile).filter(StoredFile.id == file_id).first()
    if stored_file is None:
        raise HTTPException(404, "Файл не найден")
    allowed = stored_file.uploaded_by == user.id or user.role.code in ("IECC_secretary", "admin",)
    if not allowed and user.role.code == "expert":
        expert_id = (db.query(Expert.id).filter(Expert.user_id == user.id).scalar_subquery())
        allowed = (db.query(FormAssignment.id).join(Form, Form.id == FormAssignment.form_id).filter(FormAssignment.expert_id == expert_id, FormAssignment.status == AssignmentStatus.ACTIVE, Form.files_id.contains([file_id])).first() is not None)
    if not allowed:
        raise HTTPException(403, "Нет доступа к файлу")
    return FileResponse(stored_file.storage_path, filename=stored_file.name)

@app.get('/forms/{form_id}/returns', tags=['Author'], summary='Причины возврата заявок')
def my_form_returns(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('author'))):
    form = get_owned_form(db, form_id, user.id)
    return [{'reason': x.reason, 'created_at': x.created_at} for x in db.query(FormReturn).filter(FormReturn.form_id == form.id).order_by(FormReturn.created_at.desc()).all()]

@app.get('/secretary/forms', response_model=list[FormResponse], tags=['Secretary'], summary='Реестр заявок секретаря')
def secretary_forms(status_filter: FormStatus | None = Query(default=None, alias='status'), critical_only: bool = False, search: str | None = None, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    query = load_form_query(db)
    if status_filter is not None:
        query = query.filter(Form.status == status_filter)
    today = date.today()
    candidates = query.filter(Form.status.notin_([FormStatus.DRAFT, FormStatus.REJECTED])).all()
    for item in candidates:
        days_left = 0
        cursor = today
        while cursor < item.publication_date and days_left <= 15:
            cursor += timedelta(days=1)
            if cursor.weekday() < 5:
                days_left += 1
        critical = days_left <= 15
        if item.is_critical != critical:
            item.is_critical = critical
            if critical and item.critical_since is None:
                item.critical_since = datetime.now(timezone.utc)
    db.commit()
    if critical_only:
        query = query.filter(Form.is_critical.is_(True))
    if search:
        query = query.join(User, Form.author_id == User.id).filter(or_(User.full_name.ilike(f"%{search}%"), Form.publication_place.ilike(f"%{search}%")))
    forms = query.order_by(Form.is_critical.desc(), Form.created_at.asc()).all()
    return [serialize_form(db, item) for item in forms]

@app.get('/secretary/forms/{form_id}', response_model=FormResponse, tags=['Secretary'], summary='Карточка заявки секретаря')
def secretary_form_detail(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = load_form_query(db).filter(Form.id == form_id).first()
    if not form: 
        raise HTTPException(404, 'Заявка не найдена')
    return serialize_form(form)

@app.post('/secretary/forms/{form_id}/accept', response_model=FormResponse, tags=['Secretary'], summary='Принять заявку в работу')
def accept_form(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = load_form_query(db).filter(Form.id == form_id).first()
    if form is None: 
        raise HTTPException(404, 'Заявка не найдена')
    if form.status != FormStatus.SUBMITTED: 
        raise HTTPException(409, 'Можно принять только отправленную заявку')
    form.status = FormStatus.ACCEPTED; 
    form.updated_at = datetime.now(timezone.utc); 
    db.commit()
    return serialize_form(load_form_query(db).filter(Form.id == form_id).first())

@app.post('/secretary/forms/{form_id}/return', response_model=FormResponse, tags=['Secretary'], summary='Вернуть заявку автору с причиной')
def return_form(form_id: int, data: ReturnRequest, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = load_form_query(db).filter(Form.id == form_id).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    if form.status not in (FormStatus.SUBMITTED, FormStatus.VALUES_CHECK, FormStatus.ACCEPTED):
        raise HTTPException(409, "Текущий статус не допускает возврат")
    if data.reason_id is not None:
        selected_reason = (db.query(ReturnReason).filter(ReturnReason.id == data.reason_id, ReturnReason.is_active.is_(True)).first())
        if selected_reason is None:
            raise HTTPException(422, "Указанная причина возврата не найдена или неактивна")
    db.add(FormReturn(form_id=form.id, secretary_id=user.id, reason_id=data.reason_id, comment=data.reason))
    form.status = FormStatus.REJECTED
    form.updated_at = datetime.now(timezone.utc)
    db.commit()
    form = load_form_query(db).filter(Form.id == form_id).first()
    return serialize_form(db, form)

@app.post('/secretary/forms/{form_id}/assign', tags=['Secretary'], summary='Назначить экспертов')
def assign_experts(form_id: int, data: AssignExperts, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    form = db.query(Form).filter(Form.id == form_id).first()
    if form is None:
        raise HTTPException(404, "Заявка не найдена")
    expert_ids = list(dict.fromkeys(data.expert_ids))
    experts = db.query(Expert).filter(Expert.id.in_(expert_ids)).all()
    if len(experts) != len(expert_ids):
        raise HTTPException(422, "Один или несколько экспертов не найдены")
    if any(item.status != ExpertStatus.AVAILABLE for item in experts):
        raise HTTPException(409, "Назначать можно только доступных экспертов")
    for expert in experts:
        active_assignment = (db.query(FormAssignment).filter(FormAssignment.form_id == form_id, FormAssignment.expert_id == expert.id, FormAssignment.status == AssignmentStatus.ACTIVE).first())
        if active_assignment is None:
            db.add(FormAssignment(form_id=form_id, expert_id=expert.id, assigned_by=user.id,))
    form.status = FormStatus.UNDER_REVIEW
    form.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"form_id": form_id, "assigned_expert_ids": expert_ids}

@app.get('/expert/assignments', tags=['Expert'], summary='Назначенные мне заявки')
def expert_assignments(db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    expert = db.query(Expert).filter(Expert.user_id == user.id).first()
    if expert is None:
        raise HTTPException(403, "Для пользователя не создан профиль эксперта")
    rows = (db.query(FormAssignment).options(joinedload(FormAssignment.review)).filter(FormAssignment.expert_id == expert.id, FormAssignment.status == AssignmentStatus.ACTIVE).all())
    return [{"assignment_id": item.id, "form_id": item.form_id, "assigned_at": item.assigned_at, "status": item.status.value, "review_status": item.review.status.value if item.review else None} for item in rows]

@app.get('/expert/assignments/{assignment_id}', tags=['Expert'], summary='Карточка назначенной заявки и материалы')
def expert_assignment_detail(assignment_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    assignment = get_expert_assignment(db, user.id, assignment_id)
    form = load_form_query(db).filter(Form.id == assignment.form_id).first()
    return {"assignment_id": assignment.id, "form": serialize_form(db, form)}

@app.put('/expert/assignments/{assignment_id}/review', tags=['Expert'], summary='Сохранить или отправить экспертное мнение')
def save_review(assignment_id: int, data: ReviewSave, db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    assignment = get_expert_assignment(db, user.id, assignment_id)
    review = assignment.review
    if review is None:
        review = ExpertReview(assignment_id=assignment.id)
        db.add(review)
        db.flush()
    if review.status == ReviewStatus.SUBMITTED:
        raise HTTPException(409, "Заключение уже отправлено")
    option_ids = list(dict.fromkeys(data.option_ids))
    options = (db.query(ReviewOption).filter(ReviewOption.id.in_(option_ids), ReviewOption.is_active.is_(True)).all() if option_ids else [])
    if len(options) != len(option_ids):
        raise HTTPException(422, "Некорректные пункты чек-листа")
    review.options.clear()
    review.options.extend(ExpertReviewOption(option_id=item.id) for item in options)
    review.reason = data.reason
    if data.submit:
        if not options:
            raise HTTPException(422, "Выберите хотя бы один пункт чек-листа")
        review.status = ReviewStatus.SUBMITTED
        review.submitted_at = datetime.now(timezone.utc)
        assignment.status = AssignmentStatus.COMPLETED
    db.commit()
    return {"id": review.id, "assignment_id": assignment.id, "option_ids": option_ids, "reason": review.reason, "status": review.status.value}

@app.get('/expert/review-options', tags=['Expert'], summary='Доступные пункты экспертного чек-листа')
def review_options(db: Session = Depends(get_db), user: User = Depends(require_role('expert'))):
    options = (db.query(ReviewOption).filter(ReviewOption.is_active.is_(True)).order_by(ReviewOption.sort_order).all())
    return [{"id": item.id, "code": item.code, "label": item.label, "description": item.description} for item in options]

@app.post('/secretary/forms/{form_id}/conclusion', tags=['Secretary'], summary='Сформировать итоговое заключение')
def create_conclusion(form_id: int, data: ConclusionCreate, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    if db.query(Form.id).filter(Form.id == form_id).first() is None:
        raise HTTPException(404, "Заявка не найдена")
    version = db.query(FinalConclusion).filter(FinalConclusion.form_id == form_id).count() + 1
    conclusion = FinalConclusion(form_id=form_id, version=version, prepared_by=user.id, content=data.content, status=ConclusionStatus.DRAFT,)
    db.add(conclusion)
    db.commit()
    db.refresh(conclusion)
    return {"id": conclusion.id, "form_id": form_id, "version": version, "content": conclusion.content, "status": conclusion.status.value}

@app.get('/secretary/forms/{form_id}/returns', tags=['Secretary'], summary='История возвратов заявки')
def form_returns(form_id: int, db: Session = Depends(get_db), user: User = Depends(require_role('IECC_secretary'))):
    if db.query(Form.id).filter(Form.id == form_id).first() is None:
        raise HTTPException(404, "Заявка не найдена")
    rows = (db.query(FormReturn).filter(FormReturn.form_id == form_id).order_by(FormReturn.created_at.desc()).all())
    return [{"id": item.id, "reason": item.comment, "reason_id": item.reason_id, "created_at": item.created_at, "secretary_id": item.secretary_id} for item in rows]
