import io
import os
from types import SimpleNamespace
from uuid import UUID, uuid4

import boto3
import pytest
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from botocore.stub import Stubber
from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "postgresql://localhost/expertisedocs_test")

from app import files
from app.database import get_db
from app.file_storage import FILE_PREFIX, FileStorage, get_file_storage
from app.main import app


@pytest.fixture
def api(monkeypatch):
    objects = {}
    locks = []

    class FakeS3:
        def put_object(self, *, Key, Body, ContentLength, ContentType, Metadata, **_kwargs):
            payload = Body.read()
            assert len(payload) == ContentLength
            objects[Key] = (payload, ContentType, Metadata)

        def head_object(self, *, Key, **_kwargs):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "404"}}, "HeadObject")

        def get_object(self, *, Key, **_kwargs):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
            payload, mime_type, metadata = objects[Key]
            return {
                "Body": StreamingBody(io.BytesIO(payload), len(payload)),
                "ContentType": mime_type,
                "ContentLength": len(payload),
                "Metadata": metadata,
            }

        def delete_object(self, *, Key, **_kwargs):
            objects.pop(Key, None)

    def lock(sql, params):
        assert str(sql) == "SELECT pg_advisory_xact_lock(:lock_id)"
        locks.append(params["lock_id"])

    storage = FileStorage(FakeS3(), "test-bucket")
    app.dependency_overrides[get_file_storage] = lambda: storage
    app.dependency_overrides[get_db] = lambda: SimpleNamespace(execute=lock)
    monkeypatch.setenv("FILES_API_KEY", "test-key")
    try:
        with TestClient(app, headers={"X-Files-API-Key": "test-key"}) as client:
            yield client, objects, locks
    finally:
        app.dependency_overrides.clear()


def test_file_lifecycle(api):
    client, objects, locks = api
    created = client.post("/files", files={"file": ("отчёт.txt", b"first", "text/plain; charset=ascii")})
    assert created.status_code == 201
    file_id = created.json()["id"]
    key = f"{FILE_PREFIX}{file_id}"
    url = f"/files/{file_id}"
    assert created.json() == {
        "id": file_id, "filename": "отчёт.txt", "content_type": "text/plain; charset=ascii", "size_bytes": 5,
    }
    assert set(objects) == {key}
    downloaded = client.get(url)
    assert downloaded.status_code == 200
    assert downloaded.content == b"first"
    assert downloaded.headers["Content-Disposition"] == (
        "attachment; filename*=UTF-8''%D0%BE%D1%82%D1%87%D1%91%D1%82.txt"
    )
    assert downloaded.headers["Content-Length"] == "5"
    assert downloaded.headers["Content-Type"] == "text/plain; charset=ascii"

    replacement = {"file": ("new.pdf", b"second", "application/pdf")}
    updated = client.put(url, files=replacement)
    assert updated.status_code == 200
    assert updated.json() == {
        "id": file_id, "filename": "new.pdf", "content_type": "application/pdf", "size_bytes": 6,
    }
    assert client.get(url).content == b"second"
    assert client.get(url).headers["Content-Type"] == "application/pdf"

    assert client.delete(url).json() == {"id": file_id}
    assert client.delete(url).status_code == 200
    assert client.get(url).status_code == 404
    assert client.put(url, files=replacement).status_code == 404
    assert objects == {}
    lock_id = int.from_bytes(UUID(file_id).bytes[:8], byteorder="big", signed=True)
    assert locks == [lock_id] * 4


def test_upload_validation_and_api_key(api, monkeypatch):
    client, objects, _ = api
    monkeypatch.setattr(files, "MAX_FILE_SIZE", 4)
    url = f"/files/{uuid4()}"
    assert client.get(url, headers={"X-Files-API-Key": "wrong"}).status_code == 401
    assert client.post("/files").status_code == 422
    assert client.get("/files/another-prefix").status_code == 422
    assert client.post("/files", files={"file": ("empty.txt", b"")}).status_code == 422
    assert client.post("/files", files={"file": ("../path.txt", b"x")}).status_code == 422
    assert client.post("/files", files={"file": ("large.txt", b"12345")}).status_code == 413
    assert not objects
    monkeypatch.delenv("FILES_API_KEY")
    assert client.get(url).status_code == 503
    assert client.get("/docs").status_code == 200


def test_s3_error_is_not_reported_as_missing_file(api):
    client, _, _ = api
    file_id = uuid4()
    s3 = boto3.client("s3", region_name="ru-1", aws_access_key_id="test", aws_secret_access_key="test")
    app.dependency_overrides[get_file_storage] = lambda: FileStorage(s3, "test-bucket")
    with Stubber(s3) as stub:
        stub.add_client_error(
            "get_object", "AccessDenied", "private upstream detail", 403,
            expected_params={"Bucket": "test-bucket", "Key": f"{FILE_PREFIX}{file_id}"},
        )
        response = client.get(f"/files/{file_id}")
        assert response.status_code == 502
        assert response.json() == {"detail": "Ошибка обращения к файловому хранилищу"}
        stub.assert_no_pending_responses()


def test_body_limit_and_auth_before_multipart_parser(api, monkeypatch):
    client, objects, _ = api
    monkeypatch.setattr(files, "MAX_REQUEST_SIZE", 256)
    headers = {"Content-Type": "multipart/form-data; boundary=example"}
    assert client.post("/files", headers=headers, content=b"x" * 257).status_code == 413
    bad_key = {**headers, "X-Files-API-Key": "wrong"}
    assert client.post("/files", headers=bad_key, content=b"x" * 257).status_code == 401
    parts = iter([
        b'--example\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n',
        b"x" * 257,
        b"\r\n--example--\r\n",
    ])
    assert client.post("/files", headers=headers, content=parts).status_code == 413
    assert not objects


def test_swagger_lists_only_file_routes_and_describes_fields(api):
    client, _, _ = api
    assert client.post("/login").status_code == 404
    spec = client.get("/openapi.json").json()
    assert {path: set(methods) for path, methods in spec["paths"].items()} == {
        "/files": {"post"},
        "/files/{file_id}": {"get", "put", "delete"},
    }
    schemas = spec["components"]["schemas"]
    for operations in spec["paths"].values():
        for operation in operations.values():
            assert operation["tags"] == ["Файлы"]
            assert operation["security"] == [{"APIKeyHeader": []}]
            assert "application/json" in operation["responses"]["422"]["content"]
    for schema in schemas.values():
        for field in schema["properties"].values():
            assert field["description"]
    download = spec["paths"]["/files/{file_id}"]["get"]["responses"]["200"]
    assert download["content"]["application/octet-stream"]["schema"]["format"] == "binary"
