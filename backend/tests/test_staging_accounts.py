from copy import deepcopy

import pytest

from app.staging_accounts import generate, provision, PROFILES
from app.tables import Expert, User


def test_staging_profiles_are_independent_and_revocable(client, db):
    credentials = generate()
    assert len({c["password"] for c in credentials.values()}) == 8
    provision(db, credentials)
    db.commit()
    tokens = {}
    for key, (role, _) in PROFILES.items():
        login = client.post("/login", json=credentials[key])
        assert login.status_code == 200
        tokens[key] = {"Authorization": "Bearer " + login.json()["access_token"]}
        assert client.get("/me", headers=tokens[key]).json()["role"] == role
    assert [row["full_name"] for row in client.get("/admin/chairs", headers=tokens["admin"]).json()
            if row["enabled"] and row["full_name"].startswith("Тест ")] == [PROFILES["chair"][1]]
    assert client.get("/admin/chairs", headers=tokens["chair"]).status_code == 403
    assert client.get("/expert/assignments", headers=tokens["reserve"]).status_code == 200
    provision(db, credentials)
    assert db.query(Expert).join(User).filter(User.email.in_([c["email"] for c in credentials.values()])).count() == 4
    tampered = deepcopy(credentials)
    tampered["admin"]["password"] = "x" * 43
    with pytest.raises(ValueError):
        provision(db, tampered, disable=True)
    assert client.get("/me", headers=tokens["admin"]).status_code == 200
    provision(db, credentials, disable=True)
    db.commit()
    provision(db, credentials)
    db.commit()
    for headers in tokens.values():
        assert client.get("/me", headers=headers).status_code in (401, 403)
    assert client.post("/login", json=credentials["admin"]).status_code in (401, 403)
