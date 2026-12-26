from pydantic import StrictBool, BaseModel, EmailStr, Field, ConfigDict, field_validator
from typing import Optional
from datetime import date, datetime
from decimal import Decimal


class UserRegister(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


    @field_validator("password")
    @classmethod
    def validate_bcrypt_input(cls, password: str) -> str:
        if len(password.encode("utf-8")) > 72 or "\x00" in password:
            raise ValueError("Пароль должен содержать не более 72 байт UTF-8 и не содержать нулевой символ")
        return password


class UserLogin(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshRequest(BaseModel):
    refresh_token: str


class UserOut(BaseModel):
    id: int
    full_name: str
    email: EmailStr
    role: Optional[str] = None


class RoleUpdate(BaseModel):
    role_name: str


class FieldCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)

    @field_validator('name')
    @classmethod
    def normalize_name(cls, value):
        value = ' '.join(value.split())
        if not value:
            raise ValueError('Укажите название направления')
        return value


class FieldExpertUpdate(BaseModel):
    enabled: StrictBool


class FieldUpdate(BaseModel):
    is_active: StrictBool


class UserStatusUpdate(BaseModel):
    status: str


class CoauthorIn(BaseModel):
    student: StrictBool = False
    id: int | None = None
    full_name: str = Field(min_length=2, max_length=255)
    organization: str = Field(default='', max_length=255)
    work_position: str = Field(default='', max_length=255)


class CoauthorOut(BaseModel):
    student: StrictBool = False
    id: int
    full_name: str = Field(min_length=2, max_length=255)
    organization: str = Field(default='', max_length=255)
    work_position: str = Field(default='', max_length=255)


class FormDraftCreate(BaseModel):
    original_id: int | None = Field(default=None, gt=0, strict=True)
    changes: str = Field(default="", max_length=4000)
    student: StrictBool = False
    contact: EmailStr | None = Field(default=None, max_length=254)
    supervisor: str = Field(default="", max_length=255)
    russian_title: str = Field(default="", max_length=1000)
    type: str | None = Field(default=None, max_length=100)
    title: str | None = Field(default=None, max_length=1000)
    author_organization: str | None = Field(default=None, max_length=500)
    editor: str | None = Field(default=None, max_length=255)
    coauthors: list[CoauthorIn] = Field(default_factory=list)
    publication_place: str | None = Field(default=None, max_length=500)
    publication_date: date | None = None
    first_disclosure_date: date | None = None
    language: str = Field(default='ru', max_length=50)
    direction: str | None = Field(default=None, max_length=255)
    field: str | None = Field(default=None, min_length=1, max_length=255)
    print_sheets: Decimal | None = Field(default=None, gt=0, max_digits=8, decimal_places=2)
    file_ids: list[int] = Field(default_factory=list, description=(
        "Числовые ID файлов заявки (FormFileOut.id). ID задачи загрузки и UUID объекта S3 сюда не передаются. "
        "Новый основной материал привязывается к указанной заявке автоматически после успешной обработки."
    ))


class FormDraftUpdate(FormDraftCreate):
    revision: int | None = Field(default=None, gt=0, strict=True)


class FormWithdrawal(BaseModel):
    revision: int = Field(gt=0, strict=True)


class FormSubmit(BaseModel):
    revision: int | None = Field(default=None, gt=0, strict=True)
    confirm_completeness: bool = True


class FormFileOut(BaseModel):
    id: int = Field(description="Числовой ID файла в БД для скачивания и предпросмотра участниками заявки.")
    name: str = Field(description="Исходное имя загруженного файла.")
    type: str = Field(description="Назначение файла в заявке, например material.")
    size: int = Field(description="Размер исходного файла в байтах.")
    checksum: str = Field(description="Контрольная сумма SHA-256 исходного файла.")
    model_config = ConfigDict(from_attributes=True)


class FormEventOut(BaseModel):
    id: int
    action: str
    from_status: str | None = None
    to_status: str | None = None
    comment: str | None = None
    actor_id: int | None = None
    created_at: datetime


class FormResponse(BaseModel):
    original_id: int | None = None
    changes: str = ""
    conclusion: dict | None = None
    revision: int | None = None
    version: int = 0
    versions: list[dict] = Field(default_factory=list)
    student: bool | None = None
    contact: str | None = None
    supervisor: str | None = None
    russian_title: str | None = None
    invalidated_through: int = 0
    id: int
    author_id: int
    author_name: str
    status: str
    status_label: str
    status_message: str
    type: str | None
    title: str | None
    author_organization: str | None
    editor: str | None
    language: str
    direction: str | None
    publication_place: str | None
    publication_date: date | None
    first_disclosure_date: date | None
    print_sheets: Decimal | None
    field_id: int | None
    field_name: str | None = None
    coauthors: list[CoauthorOut]
    files: list[FormFileOut] = Field(description="Текущие вложения заявки с числовыми ID.")
    created_at: datetime
    updated_at: datetime
    submitted_at: datetime | None
    is_critical: bool
    available_actions: list[str] = Field(default_factory=list)
    history: list[FormEventOut] = Field(default_factory=list)


class ReturnRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=4000)
    reason_id: int | None = None


class AssignExperts(BaseModel):
    chair_id: int | None = Field(default=None, gt=0, strict=True)
    event_id: int | None = Field(default=None, gt=0, strict=True)
    expert_ids: list[int] = Field(min_length=1, strict=True)

    @field_validator("expert_ids", mode="before")
    @classmethod
    def validate_experts(cls, ids):
        if not isinstance(ids, list) or any(type(value) is not int or value <= 0 for value in ids):
            raise ValueError("Укажите положительные идентификаторы экспертов")
        if len(set(ids)) != len(ids):
            raise ValueError("Эксперт указан несколько раз")
        return ids


class ReviewSave(BaseModel):
    expected_updated_at: datetime | None = None
    option_ids: list[int] = Field(default_factory=list)
    reason: str | None = Field(default=None, max_length=4000)
    decision: str = Field(default="", max_length=1)
    missing: str = Field(default="", max_length=4000)
    wording: dict[str, str] = Field(default_factory=dict)
    confirmed: StrictBool = False
    document_confirmed: StrictBool = False
    document_versions: dict[int, int] = Field(default_factory=dict)
    submit: StrictBool = False


class ConclusionCreate(BaseModel):
    content: str = Field(min_length=1, max_length=20000)

    @field_validator("content")
    @classmethod
    def printable(cls, value):
        if not value.strip() or any(ord(c) < 32 and c not in "\n\r\t" for c in value):
            raise ValueError("Проверьте текст заключения")
        return value


class AuthorCertificateCreate(BaseModel):
    material_type: str = Field(min_length=1, max_length=100)
    title: str = Field(min_length=1, max_length=1000)
    print_sheets: Decimal = Field(gt=0, max_digits=8, decimal_places=2)
    russian_title: str | None = Field(default=None, max_length=1000)
    all_authors_are_students: bool = False
    supervisor_full_name: str | None = Field(default=None, max_length=255)


class CertificateSignRequest(BaseModel):
    supervisor_full_name: str | None = Field(default=None, max_length=255)


class CertificateCheckRequest(BaseModel):
    original_matches: bool
    title_matches: bool
    signatures_present: bool
    comment: str | None = Field(default=None, max_length=4000)


class AuthorCertificateResponse(BaseModel):
    id: int
    form_id: int
    version: int
    material_type: str
    title: str
    russian_title: str | None = None
    print_sheets: Decimal
    pdf_file_id: int
    docx_file_id: int
    all_authors_are_students: bool
    supervisor_full_name: str | None = None
    signed_by: int | None = None
    signed_by_name: str | None = None
    signed_at: datetime | None = None
    scan_file_id: int | None = None
    scan_uploaded_at: datetime | None = None
    generation_ms: int
    audit: list[dict] = Field(default_factory=list)


class IntakeCheck(BaseModel):
    submission_id: int = Field(gt=0)
    certificate_id: int = Field(gt=0)
    marks: dict[str, StrictBool]
    originals: StrictBool
    note: str = Field(default="", max_length=4000)


class StartReview(AssignExperts):
    field_id: int = Field(gt=0, strict=True)
    event_id: int = Field(gt=0, strict=True)
    chair_id: int = Field(gt=0, strict=True)
    inspection: IntakeCheck | None = None


class RouteSelection(BaseModel):
    field_id: int = Field(gt=0)
    event_id: int = Field(gt=0)


class FieldOption(BaseModel):
    id: int
    name: str
    code: str


class SecretaryCard(FormResponse):
    edition: dict | None = None
    opinions: list[dict] = Field(default_factory=list)
    conclusion_drafts: list[dict] = Field(default_factory=list)
    selection: dict | None = None
    group_preview: dict | None = None
    assigned_group: list[dict] = Field(default_factory=list)
    route: str | None
    event_id: int | None
    active_fields: list[FieldOption]
    submission_id: int | None
    version: int
    certificate: AuthorCertificateResponse | None
    inspections: list[dict]


class ChairChange(BaseModel):
    enabled: StrictBool
    revision: int = Field(ge=0, strict=True)
