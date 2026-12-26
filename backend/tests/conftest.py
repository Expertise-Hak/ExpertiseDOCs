from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app import main
from app.database import engine, get_db
from app.tables import Role, User


@pytest.fixture
def connection():
    url = make_url(engine.url)
    if url.host != "db" or url.database != "expertise_test" or engine.dialect.name != "postgresql":
        pytest.fail("Use scripts/test.sh to run against disposable PostgreSQL.")
    with engine.connect() as connection, connection.begin() as transaction:
        try:
            yield connection
        finally:
            transaction.rollback()


@pytest.fixture
def db(connection):
    with Session(bind=connection, join_transaction_mode="create_savepoint", expire_on_commit=False) as session:
        yield session


@pytest.fixture
def client(connection, tmp_path, monkeypatch):
    monkeypatch.setenv("MATERIAL_UPLOAD_WORKERS", "0")

    def test_db():
        # A fresh session matches the production request lifecycle.
        with Session(bind=connection, join_transaction_mode="create_savepoint") as session:
            yield session

    monkeypatch.setitem(main.app.dependency_overrides, get_db, test_db)
    monkeypatch.setattr(main, "STORAGE_DIR", tmp_path)
    with TestClient(main.app) as http:
        yield http


@pytest.fixture
def account(client, db):
    def create(role="author", *, full_name="Тестовый пользователь"):
        credentials = dict(email=f"user-{uuid4().hex}@example.com", password=uuid4().hex)
        response = client.post("/register", json=dict(full_name=full_name, **credentials))
        assert response.status_code == 201, response.text
        user = response.json()
        if role != "author":
            record = db.get(User, user["id"])
            record.role_id = db.scalar(select(Role.id).where(Role.code == role))
            db.commit()
        response = client.post("/login", json=credentials)
        assert response.status_code == 200
        tokens = response.json()
        return user["id"], credentials, tokens, {"Authorization": f"Bearer {tokens['access_token']}"}

    return create
