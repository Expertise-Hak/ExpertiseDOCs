import enum

from sqlalchemy import (
    Column,
    Integer,
    BigInteger,
    String,
    ForeignKey,
    Date,
    DateTime,
    Enum,
)
from sqlalchemy.dialects.postgresql import ARRAY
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

class FormStatus(enum.StrEnum):
    DRAFT = "draft"
    SUBMITTED = "submitted"
    UNDER_REVIEW = "under_review"
    APPROVED = "approved"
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
    role_id = Column(
        Integer,
        ForeignKey("roles.id", ondelete="RESTRICT"),
        nullable=True
    )
    email = Column(String, unique=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    status = Column(
        Enum(UserStatus, name="user_status"),
        nullable=False,
        default=UserStatus.ACTIVE
    )
    last_login = Column(DateTime(timezone=True), nullable=True)
    role = relationship("Role", back_populates="users")


class Expert(Base):
    __tablename__ = "experts"
    id = Column(BigInteger, primary_key=True)
    full_name = Column(String, nullable=False)
    work_position = Column(String, nullable=False)
    subdivision = Column(String, unique=True, nullable=False)
    fields = Column(ARRAY(String), nullable=False)
    status = Column(
        Enum(ExpertStatus, name="expert_status"),
        nullable=False
    )
    substitute = Column(
        BigInteger,
        ForeignKey("experts.id", ondelete="RESTRICT"),
        nullable=True
    )
    load = Column(Integer, nullable=False)
    substitute_expert = relationship(
        "Expert",
        remote_side="Expert.id"
    )


class Form(Base):
    __tablename__ = "forms"
    id = Column(BigInteger, primary_key=True)
    author = Column(
        BigInteger,
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True
    )
    type = Column(String, nullable=False)
    coauthors_id = Column(ARRAY(BigInteger))
    publication_place = Column(String, nullable=False)
    publication_date = Column(Date, nullable=False)
    field = Column(String, nullable=False)
    files_id = Column(ARRAY(BigInteger), nullable=False)
    status = Column(
        Enum(FormStatus, name="form_status"),
        nullable=False,
        default=UserStatus.DRAFT
    )


class Files(Base):
    __tablename__ = "files"
    id = Column(BigInteger, primary_key=True)
    name = Column(String, nullable=False)
    type = Column(
        Enum(FileType, name="file_type"),
        nullable=False
    )
    size = Column(Integer, nullable=False)
    checksum = Column(String, nullable=False)


class Coauthor(Base):
    __tablename__ = "coauthors"
    id = Column(BigInteger, primary_key=True)
    full_name = Column(String, nullable=False)
    organization = Column(String, nullable=False)
    work_position = Column(String, nullable=False)
