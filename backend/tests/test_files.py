from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from uuid import UUID, uuid4

import boto3
import pytest
from botocore.config import Config
from botocore.exceptions import ClientError
from botocore.stub import Stubber
from fastapi.testclient import TestClient

from app import upload_limits
from app.auth import get_current_user
from app.database import get_db
from app.file_storage import FILE_PREFIX, FileStorage, get_file_storage
from app.main import app


@pytest.fixture
def api():
    objects = {}
    locks = []
    s3 = boto3.client(
        "s3",
        endpoint_url="https://s3.twcstorage.ru",
        region_name="ru-1",
        aws_access_key_id="test",
        aws_secret_access_key="test",
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )

    class FakeS3:
        def put_object(self, *, Key, Body, ContentLength, ContentType, Metadata, **_kwargs):
            payload = Body.read()
            assert len(payload) == ContentLength
            objects[Key] = (payload, ContentType, Metadata)

        def head_object(self, *, Key, **_kwargs):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "404"}}, "HeadObject")
            return {"Metadata": objects[Key][2]}

        def generate_presigned_url(self, operation, *, Params, ExpiresIn):
            assert operation == "get_object"
            return s3.generate_presigned_url(operation, Params=Params, ExpiresIn=ExpiresIn)

        def delete_object(self, *, Key, **_kwargs):
            objects.pop(Key, None)

    def lock(sql, params):
        assert str(sql) == "SELECT pg_advisory_xact_lock(:lock_id)"
        locks.append(params["lock_id"])

    storage = FileStorage(FakeS3(), "test-bucket")
    app.dependency_overrides[get_file_storage] = lambda: storage
    app.dependency_overrides[get_db] = lambda: SimpleNamespace(execute=lock)
    user = SimpleNamespace(id=1)
    app.dependency_overrides[get_current_user] = lambda: user
    try:
        with TestClient(app) as client:
            yield client, objects, locks, user
    finally:
        app.dependency_overrides.clear()


def test_file_lifecycle(api):
    client, objects, locks, user = api
    created = client.post("/files/s3", files={"file": ("отчёт.txt", b"first", "text/plain; charset=ascii")})
    assert created.status_code == 201
    file_id = created.json()["id"]
    key = f"{FILE_PREFIX}1/{file_id}"
    url = f"/files/s3/{file_id}"
    assert created.json() == {
        "id": file_id, "filename": "отчёт.txt", "content_type": "text/plain; charset=ascii", "size_bytes": 5,
    }
    assert set(objects) == {key}
    link_response = client.get(url)
    assert link_response.status_code == 200
    assert link_response.headers["Content-Type"] == "application/json"
    assert link_response.headers["Cache-Control"] == "no-store"
    assert set(link_response.json()) == {"url"}
    link = urlsplit(link_response.json()["url"])
    assert link.scheme == "https"
    assert link.netloc == "s3.twcstorage.ru"
    assert link.path == f"/test-bucket/{key}"
    query = parse_qs(link.query)
    assert query["X-Amz-Expires"] == ["900"]
    assert query["response-content-disposition"] == [
        "attachment; filename*=UTF-8''%D0%BE%D1%82%D1%87%D1%91%D1%82.txt",
    ]

    replacement = {"file": ("new.pdf", b"second", "application/pdf")}
    updated = client.put(url, files=replacement)
    assert updated.status_code == 200
    assert updated.json() == {
        "id": file_id, "filename": "new.pdf", "content_type": "application/pdf", "size_bytes": 6,
    }
    assert objects[key][:2] == (b"second", "application/pdf")
    user.id = 2
    assert client.get(url).status_code == 404
    assert client.put(url, files=replacement).status_code == 404
    assert client.delete(url).status_code == 200
    user.id = 1
    updated_link = urlsplit(client.get(url).json()["url"])
    assert parse_qs(updated_link.query)["response-content-disposition"] == [
        "attachment; filename*=UTF-8''new.pdf",
    ]

    assert client.delete(url).json() == {"id": file_id}
    assert client.delete(url).status_code == 200
    assert client.get(url).status_code == 404
    assert client.put(url, files=replacement).status_code == 404
    assert objects == {}
    lock_id = int.from_bytes(UUID(file_id).bytes[:8], byteorder="big", signed=True)
    assert locks == [lock_id] * 6


def test_upload_validation_and_environment_limit(api, monkeypatch):
    client, objects, _, _ = api
    monkeypatch.setenv("MAX_UPLOAD_SIZE_MIB", "1")
    assert client.post("/files/s3").status_code == 422
    assert client.get("/files/s3/invalid-id").status_code == 422
    assert client.post("/files/s3", files={"file": ("empty.txt", b"")}).status_code == 422
    assert client.post("/files/s3", files={"file": ("../path.txt", b"x")}).status_code == 422
    assert client.post("/files/s3", files={"file": ("large.txt", b"x" * (upload_limits.MIB + 1))}).status_code == 413
    assert not objects



def test_s3_error_is_not_reported_as_missing_file(api):
    client, _, _, _ = api
    file_id = uuid4()
    s3 = boto3.client("s3", region_name="ru-1", aws_access_key_id="test", aws_secret_access_key="test")
    app.dependency_overrides[get_file_storage] = lambda: FileStorage(s3, "test-bucket")
    with Stubber(s3) as stub:
        stub.add_client_error(
            "head_object", "AccessDenied", "private upstream detail", 403,
            expected_params={"Bucket": "test-bucket", "Key": f"{FILE_PREFIX}1/{file_id}"},
        )
        response = client.get(f"/files/s3/{file_id}")
        assert response.status_code == 502
        assert response.json() == {"detail": "Ошибка обращения к файловому хранилищу"}
        stub.assert_no_pending_responses()


def test_streamed_multipart_body_limit(api, monkeypatch):
    client, objects, _, _ = api
    monkeypatch.setenv("MAX_UPLOAD_SIZE_MIB", "1")
    monkeypatch.setattr(upload_limits, "MIB", 85)
    headers = {"Content-Type": "multipart/form-data; boundary=example"}
    assert client.post("/files/s3", headers=headers, content=b"x" * 257).status_code == 413
    parts = iter([
        b'--example\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\n\r\n',
        b"x" * 257,
        b"\r\n--example--\r\n",
    ])
    assert client.post("/files/s3", headers=headers, content=parts).status_code == 413
    assert not objects


def test_swagger_preserves_existing_routes_and_describes_s3_fields(api):
    client, _, _, _ = api
    assert client.get("/docs").status_code == 200
    spec = client.get("/openapi.json").json()
    assert {"post"} <= spec["paths"]["/login"].keys()
    assert {"post"} <= spec["paths"]["/files"].keys()
    assert {"get"} <= spec["paths"]["/files/{file_id}"].keys()
    s3_paths = {path: operations for path, operations in spec["paths"].items() if path.startswith("/files/s3")}
    assert {path: set(methods) for path, methods in s3_paths.items()} == {
        "/files/s3": {"post"},
        "/files/s3/{file_id}": {"get", "put", "delete"},
    }
    for operations in s3_paths.values():
        for operation in operations.values():
            assert operation["tags"] == ["Файлы S3"]
            assert operation["security"] == [{"HTTPBearer": []}]
            assert "application/json" in operation["responses"]["422"]["content"]
    for name in ("FileMetadata", "FileDownloadLink", "DeletedFile", "ErrorResponse"):
        for field in spec["components"]["schemas"][name]["properties"].values():
            assert field["description"]
    download = s3_paths["/files/s3/{file_id}"]["get"]["responses"]["200"]
    assert download["content"]["application/json"]["schema"]["$ref"] == "#/components/schemas/FileDownloadLink"
    assert spec["components"]["schemas"]["FileDownloadLink"]["properties"]["url"]["format"] == "uri"


def test_s3_uses_the_same_jwt_as_the_rest_of_the_api(client, account, monkeypatch):
    for name in ("S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"):
        monkeypatch.delenv(name, raising=False)

    file = {"file": ("sample.txt", b"sample")}
    assert client.post("/files/s3", files=file).status_code == 403
    assert client.post(
        "/files/s3", files=file, headers={"Authorization": "Bearer invalid"}
    ).status_code == 401
    _, _, _, headers = account()
    assert client.get("/me", headers=headers).status_code == 200
    assert client.post("/files/s3", files=file, headers=headers).status_code == 503
