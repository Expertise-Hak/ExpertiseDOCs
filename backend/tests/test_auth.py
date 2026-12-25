from datetime import timedelta

import pytest
from sqlalchemy import select

from app.auth import generate_token
from app.tables import AuthSession, User


def test_registration_persists_author_and_hash(client, db, account):
    user_id, credentials, _, headers = account()
    profile = client.get("/me", headers=headers)
    assert profile.status_code == 200
    assert profile.json() == dict(id=user_id, full_name="Тестовый пользователь",
                                  email=credentials["email"], role="author")
    user = db.scalar(select(User).where(User.email == credentials["email"]))
    assert user.id == user_id
    assert user.password_hash != credentials["password"]
    assert client.post("/register", json=dict(full_name="Повтор", **credentials)).status_code == 409


@pytest.mark.parametrize("changes", [{"email": "invalid"}, {"password": "short"}, {"password": "я" * 37},
                                     {"password": "local\x00password"}, {"full_name": ""}])
def test_invalid_registration(client, db, changes):
    body = dict(full_name="Тестовый автор", email="invalid-input@example.com", password="test-password")
    body.update(changes)
    assert client.post("/register", json=body).status_code == 422
    assert db.scalar(select(User.id).where(User.email == body["email"])) is None


def test_login_rejects_bad_credentials_and_refresh_requires_refresh_token(client, account):
    user_id, credentials, tokens, _ = account()
    assert client.post("/login", json=dict(credentials, password="wrong-password")).status_code == 401
    assert client.post("/login", json=dict(credentials, email="missing@example.com")).status_code == 401
    assert client.post("/refresh", json={"refresh_token": tokens["access_token"]}).status_code == 401
    response = client.post("/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert response.status_code == 200
    assert client.get("/me", headers={"Authorization": f"Bearer {response.json()['access_token']}"}).json()["id"] == user_id


def test_profile_rejects_anonymous_expired_and_refresh_token(client, account):
    user_id, _, tokens, _ = account()
    assert client.get("/me").status_code == 403
    expired = generate_token({"sub": str(user_id)}, timedelta(seconds=-60), "access")
    for token in (expired, tokens["refresh_token"], "invalid-token"):
        assert client.get("/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_role_and_block_changes_apply_to_live_session(client, account):
    user_id, credentials, tokens, author = account()
    _, _, _, admin = account("admin")
    role = f"/admin/users/{user_id}/role"
    status = f"/admin/users/{user_id}/status"
    assert client.patch(role, json={"role_name": "admin"}, headers=author).status_code == 403
    assert client.patch(role, json={"role_name": "unknown"}, headers=admin).status_code == 400
    assert client.patch(role, json={"role_name": "IECC_secretary"}, headers=admin).status_code == 200
    assert client.get("/forms", headers=author).status_code == 403
    assert client.get("/secretary/forms", headers=author).status_code == 200
    assert client.patch(status, json={"status": "blocked"}, headers=admin).status_code == 200
    assert client.get("/me", headers=author).status_code == 403
    assert client.post("/login", json=credentials).status_code == 403
    assert client.post("/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 403


def test_rotated_refresh_and_logout_preserve_a_separate_session(client, db, account):
    user_id, credentials, tokens, headers = account()
    session = db.scalar(select(AuthSession).where(AuthSession.user_id == user_id))
    original_expiry = session.expires_at
    separate = client.post("/login", json=credentials)
    assert separate.status_code == 200
    updated = client.post("/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert updated.status_code == 200
    db.refresh(session)
    assert session.expires_at == original_expiry
    assert client.post("/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 401
    assert client.post("/logout", headers=headers).status_code == 204
    renewed_bearer = {"Authorization": f"Bearer {updated.json()['access_token']}"}
    assert client.get("/me", headers=renewed_bearer).status_code == 401
    assert client.post("/refresh", json={"refresh_token": updated.json()["refresh_token"]}).status_code == 401
    separate_bearer = {"Authorization": f"Bearer {separate.json()['access_token']}"}
    assert client.get("/me", headers=separate_bearer).status_code == 200


def test_registration_validation_does_not_echo_password(client):
    password = "x" * 129
    response = client.post("/register", json={
        "email": "invalid-input@example.com", "full_name": "Тестовый автор", "password": password
    })
    assert response.status_code == 422
    assert password not in response.text
    assert response.headers["cache-control"] == "no-store"
