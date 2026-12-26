import enum

from sqlalchemy import (
    Column, Integer, BigInteger,
    String, Text, ForeignKey,
    Date, DateTime, Boolean, Numeric,
    Enum, CheckConstraint, UniqueConstraint, func
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import declarative_base, relationship


Base = declarative_base()


class UserStatus(enum.StrEnum):
    ACTIVE = "active"
    BLOCKED = "blocked"


class ExpertStatus(enum.StrEnum):
    AVAILABLE = "available"
    VACATION = "vacation"
    BUSINESS_TRIP = "business_trip"
    INACTIVE = "inactive"


class FileType(enum.StrEnum):
    MATERIAL = "material"
    RESEARCH = "research"
    THESES = "theses"
    ABSTRACT = "abstract"
    CERTIFICATE = "certificate"
    CERTIFICATE_SCAN = "certificate_scan"


class FormStatus(enum.StrEnum):
    DRAFT = "draft"
    SUBMITTED = "submitted"
    VALUES_CHECK = "values_check"
    ACCEPTED = "accepted"
    UNDER_REVIEW = "under_review"
    EXTERNAL = "external"
    AWAITING_APPROVEMENT = "awaiting_approvement"
    APPROVED = "approved"
    REJECTED = "rejected"
    ARCHIVED = "archived"


class AssignmentStatus(str, enum.Enum):
    ACTIVE = 'active'
    COMPLETED = 'completed'
    REPLACED = 'replaced'
    CANCELLED = 'cancelled'


class ReviewStatus(str, enum.Enum):
    DRAFT = 'draft'
    SUBMITTED = 'submitted'
    WITHDRAWN = 'withdrawn'

class ConclusionStatus(enum.Enum):
    DRAFT = "draft"
    SUBMITTED = "submitted"
    CONFIRMED = "confirmed"
    REJECTED = "rejected"

class Role(Base):
    __tablename__ = "roles"
    id = Column(Integer, primary_key=True)
    code = Column(String, unique=True, nullable=False)
    description = Column(String, nullable=False)
    users = relationship("User", back_populates="role")


class User(Base):
    __tablename__ = "users"
    id = Column(BigInteger, primary_key=True)
    full_name = Column(String, nullable=False)
    role_id = Column(Integer, ForeignKey("roles.id", ondelete="RESTRICT"), nullable=True)
    email = Column(String, unique=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    status = Column(Enum(UserStatus, name="user_status", values_callable=lambda enum_cls: [e.value for e in enum_cls]), nullable=False, default=UserStatus.ACTIVE)
    last_login = Column(DateTime(timezone=True), nullable=True)
    role = relationship("Role", back_populates="users")
    forms = relationship("Form", back_populates="author")


class Field(Base):
    __tablename__ = 'fields'
    id = Column(BigInteger, primary_key=True)
    code = Column(String(100), unique=True, nullable=False)
    name = Column(String(255), nullable=False)
    description = Column(Text)
    is_active = Column(Boolean, nullable=False, default=True)
    route = Column(String(1), nullable=False, default='Б')


class MaterialType(Base):
    __tablename__ = 'material_types'
    id = Column(BigInteger, primary_key=True)
    code = Column(String(100), unique=True, nullable=False)
    name = Column(String(255), nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)


class ReturnReason(Base):
    __tablename__ = "return_reasons"

    id = Column(BigInteger, primary_key=True)
    code = Column(String(100), unique=True, nullable=False)
    name = Column(String(255), nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)    


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id = Column(String(36), primary_key=True)
    user_id = Column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    refresh_id = Column(String(36), nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)


class Coauthor(Base):
    __tablename__ = 'coauthors'
    id = Column(BigInteger, primary_key=True)
    full_name = Column(String(255), nullable=False)
    organization = Column(String(255), nullable=False, default='')
    work_position = Column(String(255), nullable=False, default='')


class StoredFile(Base):
    __tablename__ = 'files'
    id = Column(BigInteger, primary_key=True)
    name = Column(String(500), nullable=False)
    type = Column(Enum(FileType, name='file_type', values_callable=lambda enum_cls: [e.value for e in enum_cls]), nullable=False)
    size = Column(BigInteger, nullable=False)
    checksum = Column(String(64), nullable=False)
    storage_path = Column(Text)
    uploaded_by = Column(BigInteger, ForeignKey('users.id'))
    material_form_id = Column(BigInteger, ForeignKey('forms.id'))
    original_object_id = Column(UUID(as_uuid=True))
    pdf_object_id = Column(UUID(as_uuid=True))
    deleted_at = Column(DateTime(timezone=True))


class Form(Base):
    __tablename__ = 'forms'
    id = Column(BigInteger, primary_key=True)
    author_id = Column(BigInteger, ForeignKey('users.id', ondelete='RESTRICT'), nullable=False)
    deleted_at = Column(DateTime(timezone=True))
    type = Column(String(100))
    type_label_snapshot = Column(String(255))
    title = Column(String(1000))
    author_organization = Column(String(500))
    editor = Column(String(255))
    print_sheets = Column(Numeric(8, 2))
    first_disclosure_date = Column(Date)
    coauthors_id = Column(ARRAY(BigInteger), nullable=False, default=list)
    language = Column(String(50), nullable=False, default='ru')
    direction = Column(String(255))
    publication_place = Column(String(500))
    publication_date = Column(Date)
    field_id = Column(BigInteger, ForeignKey('fields.id', ondelete='RESTRICT'))
    field_name_snapshot = Column(String(255))
    field_route_snapshot = Column(String(1))
    files_id = Column(ARRAY(BigInteger), nullable=False, default=list)
    status = Column(Enum(FormStatus, name='form_status', values_callable=lambda enum_cls: [e.value for e in enum_cls]), nullable=False, default=FormStatus.DRAFT)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    submitted_at = Column(DateTime(timezone=True))
    is_critical = Column(Boolean, nullable=False, default=False)
    critical_since = Column(DateTime(timezone=True))
    author = relationship('User', back_populates='forms')
    field = relationship('Field')
    returns = relationship('FormReturn')
    assignments = relationship('FormAssignment')
    final_conclusions = relationship("FinalConclusion", back_populates="form")
    events = relationship("FormEvent", back_populates="form", order_by="FormEvent.created_at")
    certificates = relationship("AuthorCertificate", back_populates="form", order_by="AuthorCertificate.version")
    __table_args__ = (
        CheckConstraint(
            """
            status NOT IN (
                'submitted', 'values_check', 'accepted', 'under_review',
                'awaiting_approvement', 'approved', 'archived'
            ) OR (
                author_id IS NOT NULL
                AND type IS NOT NULL
                AND publication_place IS NOT NULL
                AND publication_date IS NOT NULL
                AND field_id IS NOT NULL
            )
            """,
            name="form_complete",
        ),
    )


class FormEvent(Base):
    __tablename__ = "form_events"

    id = Column(BigInteger, primary_key=True)
    form_id = Column(BigInteger, ForeignKey("forms.id", ondelete="CASCADE"), nullable=False)
    actor_id = Column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    action = Column(String(100), nullable=False)
    from_status = Column(String(50))
    to_status = Column(String(50))
    comment = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    form = relationship("Form", back_populates="events")
    actor = relationship("User")


class AuthorCertificate(Base):
    __tablename__ = "author_certificates"

    id = Column(BigInteger, primary_key=True)
    form_id = Column(BigInteger, ForeignKey("forms.id", ondelete="CASCADE"), nullable=False)
    version = Column(Integer, nullable=False)
    material_type = Column(String(100), nullable=False)
    title = Column(String(1000), nullable=False)
    russian_title = Column(String(1000))
    print_sheets = Column(Numeric(8, 2), nullable=False)
    pdf_file_id = Column(BigInteger, ForeignKey("files.id", ondelete="RESTRICT"), nullable=False)
    docx_file_id = Column(BigInteger, ForeignKey("files.id", ondelete="RESTRICT"), nullable=False)
    all_authors_are_students = Column(Boolean, nullable=False, default=False)
    supervisor_full_name = Column(String(255))
    signed_by = Column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    signed_by_name = Column(String(255))
    signed_at = Column(DateTime(timezone=True))
    scan_file_id = Column(BigInteger, ForeignKey("files.id", ondelete="RESTRICT"))
    scan_uploaded_at = Column(DateTime(timezone=True))
    generation_ms = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    form = relationship("Form", back_populates="certificates")
    pdf_file = relationship("StoredFile", foreign_keys=[pdf_file_id])
    docx_file = relationship("StoredFile", foreign_keys=[docx_file_id])
    scan_file = relationship("StoredFile", foreign_keys=[scan_file_id])
    audit = relationship("CertificateAudit", back_populates="certificate", order_by="CertificateAudit.created_at", cascade="all, delete-orphan")
    __table_args__ = (UniqueConstraint("form_id", "version"),)


class CertificateAudit(Base):
    __tablename__ = "certificate_audit"

    id = Column(BigInteger, primary_key=True)
    certificate_id = Column(BigInteger, ForeignKey("author_certificates.id", ondelete="CASCADE"), nullable=False)
    actor_id = Column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    event = Column(String(50), nullable=False)
    details = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    certificate = relationship("AuthorCertificate", back_populates="audit")
    actor = relationship("User")


class Expert(Base):
    __tablename__ = 'experts'
    id = Column(BigInteger, primary_key=True)
    user_id = Column(BigInteger, ForeignKey('users.id', ondelete='RESTRICT'), unique=True)
    full_name = Column(String(255), nullable=False)
    work_position = Column(String(255), nullable=False)
    subdivision = Column(String(255), nullable=False)
    fields = Column(ARRAY(BigInteger), nullable=False, default=list)
    status = Column(Enum(ExpertStatus, name='expert_status', values_callable=lambda enum_cls: [e.value for e in enum_cls]), nullable=False, default=ExpertStatus.AVAILABLE)
    substitute = Column(BigInteger, ForeignKey('experts.id', ondelete='RESTRICT'))
    absence_from = Column(Date)
    absence_to = Column(Date)
    load = Column(Integer, nullable=False, default=0)
    availability = Column(Text, nullable=False, server_default="ready")
    accepts_urgent = Column(Boolean, nullable=False, server_default="false")
    reserve_only = Column(Boolean, nullable=False, server_default="false")
    user = relationship('User')
    substitute_expert = relationship("Expert", remote_side=[id])

class FormAssignment(Base):
    __tablename__ = 'form_assignments'
    submission_version = Column(Integer)
    id = Column(BigInteger, primary_key=True)
    form_id = Column(BigInteger, ForeignKey('forms.id', ondelete='RESTRICT'))
    expert_id = Column(BigInteger, ForeignKey('experts.id', ondelete='RESTRICT'), nullable=False)
    assigned_by = Column(BigInteger, ForeignKey('users.id'), nullable=False)
    assigned_at = Column(DateTime(timezone=True), server_default=func.now())
    status = Column(Enum(AssignmentStatus, name='assignment_status', values_callable=lambda enum_cls: [e.value for e in enum_cls]), nullable=False, default=AssignmentStatus.ACTIVE)
    review = relationship("ExpertReview", back_populates="assignment", uselist=False)


class ReviewOption(Base):
    __tablename__ = 'review_options'
    id = Column(BigInteger, primary_key=True)
    code = Column(String(100), unique=True, nullable=False)
    label = Column(String(500), nullable=False)
    description = Column(Text)
    is_active = Column(Boolean, nullable=False, default=True)
    sort_order = Column(Integer, nullable=False, default=0)


class ExpertReview(Base):
    __tablename__ = 'expert_reviews'
    id = Column(BigInteger, primary_key=True)
    assignment_id = Column(BigInteger, ForeignKey('form_assignments.id', ondelete='RESTRICT'), unique=True, nullable=False)
    reason = Column(Text)
    status = Column(Enum(ReviewStatus, name='review_status', values_callable=lambda enum_cls: [e.value for e in enum_cls]), nullable=False, default=ReviewStatus.DRAFT)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
    submitted_at = Column(DateTime(timezone=True))
    options = relationship('ExpertReviewOption', cascade='all, delete-orphan')
    assignment = relationship("FormAssignment", back_populates="review")


class ExpertReviewOption(Base):
    __tablename__ = 'expert_review_options'
    review_id = Column(BigInteger, ForeignKey('expert_reviews.id', ondelete='CASCADE'), primary_key=True)
    option_id = Column(BigInteger, ForeignKey('review_options.id', ondelete='RESTRICT'), primary_key=True)
    option = relationship('ReviewOption')


class FormReturn(Base):
    __tablename__ = 'form_returns'
    id = Column(BigInteger, primary_key=True)
    form_id = Column(BigInteger, ForeignKey('forms.id', ondelete='RESTRICT'), nullable=False)
    secretary_id = Column(BigInteger, ForeignKey('users.id'), nullable=False)
    reason_id = Column(BigInteger, ForeignKey('return_reasons.id', ondelete='RESTRICT'))
    reason = Column(Text, nullable=False)
    legacy_reviews_without_pdf = Column(Integer, nullable=False, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    resolved_at = Column(DateTime(timezone=True))


class FinalConclusion(Base):
    __tablename__ = 'final_conclusions'
    id = Column(BigInteger, primary_key=True)
    form_id = Column(BigInteger, ForeignKey('forms.id', ondelete='RESTRICT'), nullable=False)
    version = Column(Integer, nullable=False, default=1)
    prepared_by = Column(BigInteger, ForeignKey('users.id'), nullable=False)
    content = Column(Text)
    status = Column(String(30), nullable=False, default='draft')
    confirmed_by = Column(BigInteger, ForeignKey('users.id'))
    confirmed_at = Column(DateTime(timezone=True))
    rejection_reason = Column(Text)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    __table_args__ = (UniqueConstraint('form_id', 'version'),)
    form = relationship("Form", back_populates="final_conclusions")


class AuthorDetails(Base):
    original_id = Column(BigInteger, ForeignKey("forms.id", ondelete="RESTRICT"))
    changes = Column(Text, nullable=False, default="")
    __tablename__ = "form_author_details"
    form_id = Column(BigInteger, ForeignKey("forms.id", ondelete="CASCADE"), primary_key=True)
    contact = Column(String(254))
    student = Column(Boolean, nullable=False, default=False)
    student_coauthors = Column(ARRAY(BigInteger), nullable=False, default=list)
    supervisor = Column(String(255), nullable=False, default="")
    russian_title = Column(String(1000), nullable=False, default="")
    invalidated_through = Column(Integer, nullable=False, default=0)


class CommissionSetting(Base):
    __tablename__ = "commission_settings"
    configured = Column(Boolean, nullable=False, server_default="false")
    route = Column(String(1), primary_key=True)
    minimum = Column(Integer, nullable=False)
    quorum = Column(Integer, nullable=False)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(BigInteger, primary_key=True)
    actor_id = Column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    action = Column(String(100), nullable=False)
    object_type = Column(String(100))
    object_id = Column(String(100))
    ip_address = Column(String(64))
    details = Column(JSONB, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    actor = relationship("User")


class DocumentTemplate(Base):
    __tablename__ = "document_templates"
    id = Column(BigInteger, primary_key=True)
    code = Column(String(100), nullable=False)
    name = Column(String(255), nullable=False)
    content = Column(Text, nullable=False)
    version = Column(Integer, nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_by = Column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    creator = relationship("User")
    __table_args__ = (UniqueConstraint("code", "version"),)
