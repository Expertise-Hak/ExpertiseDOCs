from io import BytesIO
from uuid import UUID, uuid4

import pytest
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from fastapi import HTTPException
from pypdf import PdfWriter
from sqlalchemy import text
from sqlalchemy.orm import Session

from app import material_uploads
from app.file_storage import FILE_PREFIX, MATERIAL_PREFIX, FileStorage
from app.tables import StoredFile


@pytest.fixture
def uploads(monkeypatch, connection):
    objects = {}
    events = []
    output = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    writer.write(output)
    pdf = output.getvalue()

    class Bucket:
        fail_pdf = False

        def put_object(self, *, Key, Body, **kwargs):
            events.append(("put", Key))
            objects[Key] = Body.read()
            if self.fail_pdf and kwargs["ContentType"] == "application/pdf":
                raise ClientError({"Error": {"Code": "Timeout"}}, "PutObject")

        def get_object(self, *, Key, **kwargs):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")
            content = objects[Key]
            return {"Body": StreamingBody(BytesIO(content), len(content)), "ContentLength": len(content)}

        def delete_object(self, *, Key, **kwargs):
            events.append(("delete", Key))
            objects.pop(Key, None)

    bucket = Bucket()
    monkeypatch.setattr(material_uploads, "get_file_storage", lambda: FileStorage(bucket, "test"))
    monkeypatch.setattr(material_uploads, "session", lambda: Session(bind=connection, join_transaction_mode="create_savepoint"))
    monkeypatch.setattr(material_uploads, "convert_to_pdf", lambda content, suffix: pdf)
    return bucket, objects, events, pdf


def start(client, headers, form, *, request_id=None, payload=b"{\\rtf1 sample}", name="material.rtf", replace=None):
    data = {"revision": form["revision"], "request_id": request_id or str(uuid4())}
    if replace:
        data["replace_file_id"] = replace
    return client.post(f"/forms/{form['id']}/material-uploads", headers=headers,
                       data=data, files={"file": (name, payload)})


def process(db, task):
    material_uploads.process(db, material_uploads.job_by_id(db, UUID(task["id"])))


def test_atomic_upload_and_draft_deletion(client, db, account, uploads):
    _, _, _, author = account()
    _, _, _, other = account()
    _, _, _, secretary = account("IECC_secretary")
    _, _, _, expert = account("expert")
    _, objects, events, pdf = uploads
    form = client.post("/forms", json={"title": "Материал автора"}, headers=author).json()
    path = f"/forms/{form['id']}"
    malformed = client.post(path + "/material-uploads", headers={**author, "Content-Type": "multipart/form-data"},
                            content=b"missing multipart boundary")
    assert malformed.status_code == 400
    assert malformed.json()["detail"]["stage"] == "upload"
    legacy = client.post("/files?type=material", headers=author, files={"file": ("sample.rtf", b"{\\rtf1 sample}")})
    assert legacy.status_code == 409 and legacy.json()["detail"]["code"] == "form_scoped_upload_required"
    wrong = start(client, author, form, payload=b"not an RTF")
    assert wrong.status_code == 422 and wrong.json()["detail"]["stage"] == "upload"
    assert not events

    accepted = start(client, author, form)
    assert accepted.status_code == 202, accepted.text
    task = accepted.json()
    assert task["state"] == "queued" and task["file"] is None
    status_url = path + "/material-uploads/" + task["id"]
    assert client.get(path + "/material-uploads", headers=author).json()["id"] == task["id"]
    assert client.get(status_url, headers=other).status_code == 404
    assert start(client, author, form, request_id=task["id"]).json()["id"] == task["id"]
    assert start(client, author, form).status_code == 409
    assert client.post(path + "/submit", headers=author, json={}).status_code == 409
    assert client.get(path, headers=author).json()["files"] == []
    assert not events

    process(db, task)
    status = client.get(status_url, headers=author).json()
    assert status["state"] == "succeeded", status
    attached = status["file"]
    assert isinstance(attached["id"], int)
    card = client.get(path, headers=author).json()
    assert card["files"] == [attached]
    assert client.get(path + "/material-uploads", headers=author).json() is None
    assert len(objects) == 2 and all(key.startswith(MATERIAL_PREFIX) for key in objects)
    assert not any(key.startswith(FILE_PREFIX) for key in objects)
    file_url = f"/files/{attached['id']}"
    assert client.get(file_url, headers=author).content == b"{\\rtf1 sample}"
    assert client.get(file_url + "/prepared", headers=author).content == pdf
    assert client.get(file_url, headers=other).status_code == 403
    assert client.get(file_url, headers=secretary).status_code == 403
    assert client.get(file_url + "?preview=true", headers=expert).status_code == 403
    assert client.post("/forms", headers=author, json={"file_ids": [attached["id"]]}).status_code == 422

    assert client.delete(path, headers=other, params={"revision": card["revision"]}).status_code == 404
    assert client.delete(path, headers=author, params={"revision": form["revision"]}).status_code == 409
    assert client.delete(path, headers=author, params={"revision": card["revision"]}).status_code == 204
    assert client.get(path, headers=author).status_code == 404
    assert client.get("/forms", headers=author).json() == []
    assert client.get(file_url, headers=author).status_code == 404
    assert client.get(file_url + "/prepared", headers=author).status_code == 404
    assert material_uploads.delete_once() and material_uploads.delete_once()
    assert objects == {}


@pytest.mark.parametrize("stage", ["conversion", "storage", "deleted"])
def test_failed_task_clears_input_and_partial_objects(client, db, account, uploads, monkeypatch, stage):
    user, _, _, author = account()
    bucket, objects, events, _ = uploads
    form = client.post("/forms", json={}, headers=author).json()
    path = f"/forms/{form['id']}"
    task = start(client, author, form).json()

    if stage == "conversion":
        def broken(*args):
            raise HTTPException(422, "Конвертер отклонил документ")

        monkeypatch.setattr(material_uploads, "convert_to_pdf", broken)
    elif stage == "storage":
        bucket.fail_pdf = True
    else:
        assert client.delete(path, params={"revision": form["revision"]}, headers=author).status_code == 204

    process(db, task)
    result = client.get(path + "/material-uploads/" + task["id"], headers=author).json()
    assert result["state"] == "failed"
    assert result["error"]["stage"] == ("attachment" if stage == "deleted" else stage)
    assert result["error"]["message"]
    assert result["file"] is None
    assert db.execute(text("SELECT payload IS NULL FROM material_uploads WHERE id=:id"),
                      {"id": UUID(task["id"])}).scalar_one()
    assert db.query(StoredFile).filter_by(uploaded_by=user).count() == 0
    if stage == "storage":
        assert len(objects) == 2
        assert material_uploads.delete_once() and material_uploads.delete_once()
        assert not objects
    else:
        assert not events


def test_material_upload_openapi_documents_request_and_response(client):
    schemas = client.get("/openapi.json").json()["components"]["schemas"]
    for name in ("MaterialUploadStatus", "MaterialUploadError", "MaterialUploadErrorResponse", "FormFileOut"):
        assert all(field["description"] for field in schemas[name]["properties"].values())
    body = next(schema for name, schema in schemas.items() if name.startswith("Body_start_forms_"))
    assert set(body["properties"]) == {"file", "request_id", "revision", "replace_file_id"}
    assert all(field["description"] for field in body["properties"].values())


def test_recovery_fences_stale_attempt_and_cleans_unpublished_objects(client, db, account, uploads):
    _, _, _, author = account()
    _, objects, _, pdf = uploads
    form = client.post("/forms", json={}, headers=author).json()
    task = start(client, author, form).json()
    current, stale, object_id = uuid4(), uuid4(), uuid4()
    job_id = UUID(task["id"])
    db.execute(text("""
        UPDATE material_uploads SET state='processing', stage='storage', attempt_id=:attempt,
            original_object_id=:object, pdf_object_id=:object WHERE id=:id
    """), dict(attempt=current, object=object_id, id=job_id))
    db.commit()
    job = material_uploads.job_by_id(db, job_id)
    objects[f"{MATERIAL_PREFIX}{job['owner_id']}/{object_id}"] = pdf
    material_uploads.fail(db, job_id, stale, "conversion", "late_error", "Устаревший обработчик")
    assert material_uploads.job_by_id(db, job_id)["state"] == "processing"
    assert not material_uploads.delete_once()

    process(db, task)
    status = material_uploads.job_by_id(db, job_id)
    assert status["state"] == "failed" and status["error_code"] == "interrupted"
    assert material_uploads.delete_once()
    assert not objects
