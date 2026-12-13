from pydantic import BaseModel, EmailStr, Field, ConfigDict
from typing import Optional
from datetime import date, datetime


class UserRegister(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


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


class UserStatusUpdate(BaseModel):
    status: str


class CoauthorIn(BaseModel):
    id: int | None = None
    full_name: str = Field(min_length=2, max_length=255)
    organization: str = Field(default="", max_length=255)
    work_position: str = Field(default="", max_length=255)


class CoauthorOut(BaseModel):
    id: int
    full_name: str = Field(min_length=2, max_length=255)
    organization: str = Field(default='', max_length=255)
    work_position: str = Field(default='', max_length=255)


class FormDraftCreate(BaseModel):
    type: str | None = Field(default=None, max_length=100)
    coauthors: list[CoauthorIn] = Field(default_factory=list)
    publication_place: str | None = Field(default=None, max_length=500)
    publication_date: date | None = None
    language: str = Field(default='ru', max_length=50)
    direction: str | None = Field(default=None, max_length=255)
    field: str | None = Field(default=None, min_length=1, max_length=255)
    file_ids: list[int] = Field(default_factory=list)


class FormDraftUpdate(FormDraftCreate):
    pass


class FormSubmit(BaseModel):
    confirm_completeness: bool = True


class FormFileOut(BaseModel):
    id: int
    name: str
    type: str
    size: int
    checksum: str
    model_config = ConfigDict(from_attributes=True)


class FormResponse(BaseModel):
    id: int
    author_id: int
    status: str
    type: str | None
    language: str
    direction: str | None
    publication_place: str | None
    publication_date: date | None
    field_id: int | None
    field_name: str | None = None
    coauthors: list[CoauthorOut]
    files: list[FormFileOut]
    created_at: datetime
    updated_at: datetime
    submitted_at: datetime | None
    is_critical: bool


class ReturnRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=4000)
    reason_id: int | None = None


class AssignExperts(BaseModel):
    expert_ids: list[int] = Field(min_length=1)


class ReviewSave(BaseModel):
    option_ids: list[int] = Field(default_factory=list)
    reason: str | None = Field(default=None, max_length=4000)
    submit: bool = False


class ConclusionCreate(BaseModel):
    content: str = Field(min_length=1)
