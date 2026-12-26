from datetime import date, datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from uuid import UUID, uuid4

import pytest
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from docx import Document
from pypdf import PdfWriter
from pypdf.annotations import Text as PdfNote
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import material_uploads, review_documents
from app.main import working_days_between
from app.file_storage import FileStorage, MATERIAL_PREFIX, REVIEW_PREFIX
from app.tables import Expert, Field, Form, FormEvent, FormStatus, ReviewOption


def checked(response, status=200):
    assert response.status_code == status, response.text
    return response.json()


def test_migrations_applied_exactly_once(db):
    expected = sorted(path.name for path in Path("migrations").glob("*.sql"))
    assert expected
    assert list(db.scalars(text("SELECT filename FROM schema_migrations ORDER BY filename"))) == expected
    assert db.scalar(text("SELECT to_regclass('public.auth_sessions') IS NOT NULL")) is True
    assert db.scalar(text("SELECT to_regclass('public.ix_auth_sessions_user_expiry') IS NOT NULL")) is True
    assert db.scalar(text("SELECT count(*) FROM roles WHERE code IN ('author', 'admin', 'IECC_secretary', 'expert')")) == 4


def test_api_database_role_is_not_a_schema_owner(db):
    privileges = db.execute(text("""
        SELECT (SELECT rol.rolsuper FROM pg_roles AS rol WHERE rol.rolname = 'expertisedocs_migrator'),
               has_schema_privilege('expertisedocs_migrator', 'public', 'CREATE'),
               role.rolsuper,
               has_schema_privilege(current_user, 'public', 'CREATE'),
               has_table_privilege(current_user, 'public.users', 'SELECT'),
               has_table_privilege(current_user, 'public.schema_migrations', 'SELECT'),
               has_table_privilege(current_user, 'public.schema_migrations', 'INSERT')
        FROM pg_roles AS role
        WHERE role.rolname = current_user
    """)).one()
    assert privileges == (False, True, False, False, True, True, False)


@pytest.mark.parametrize("data", [
    {"print_sheets": 0}, {"print_sheets": "1.001"}, {"publication_date": "2026-02-30"},
    {"title": "a" * 1001}, {"file_ids": [0]},
])
def test_invalid_draft_is_not_persisted(client, db, account, data):
    user, _, _, author = account()
    assert client.post("/forms", json=data, headers=author).status_code == 422
    assert db.scalar(select(Form.id).where(Form.author_id == user)) is None


def test_draft_ownership_and_role_boundaries(client, account):
    _, _, _, author = account()
    _, _, _, other = account()
    _, _, _, expert = account("expert")
    _, _, _, admin = account("admin")
    draft = checked(client.post("/forms", json={"title": "Свой черновик"}, headers=author), 201)
    path = f"/forms/{draft['id']}"
    assert client.get(path, headers=other).status_code == 404
    assert client.patch(path, json={"title": "Чужая правка"}, headers=other).status_code == 404
    assert client.get(path, headers=expert).status_code == 403
    assert client.get(path, headers=admin).status_code == 403
    assert client.patch(path, json={"title": "Правка администратора"}, headers=admin).status_code == 403
    assert client.get(f"/secretary/forms/{draft['id']}", headers=admin).status_code == 403
    assert client.get("/expert/assignments", headers=admin).status_code == 403
    assert client.get("/expert/assignments", headers=author).status_code == 403
    assert client.get("/secretary/forms", headers=author).status_code == 403
    users = checked(client.get("/admin/users", headers=admin))
    assert all("title" not in item and "files" not in item and "content" not in item for item in users)
    assert checked(client.get(path, headers=author))["title"] == "Свой черновик"
    assert checked(client.get("/forms", headers=other)) == []
    response = client.post(path + "/submit", json={}, headers=author)
    assert response.status_code == 422
    assert response.json()["detail"]["missing"]
    assert checked(client.get(path, headers=author))["status"] == "draft"


def test_admin_audit_is_not_available_to_secretary_or_expert(client, account):
    _, _, _, secretary = account("IECC_secretary")
    _, _, _, expert = account("expert")
    _, _, _, author = account()
    _, _, _, admin = account("admin")
    for headers in (secretary, expert, author):
        assert client.get("/admin/audit", headers=headers).status_code == 403
        assert client.get("/admin/audit/export?format=csv", headers=headers).status_code == 403
    assert client.get("/admin/audit", headers=admin).status_code == 200
    assert client.get("/admin/audit/export?format=csv", headers=admin).status_code == 200


def test_submission_deadline_counts_weekdays_and_excludes_today():
    monday = date(2026, 1, 12)
    assert working_days_between(monday, date(2026, 1, 30)) == 14
    assert working_days_between(monday, date(2026, 2, 2)) == 15
    assert working_days_between(monday, monday) == 0


def test_foreign_submission_requires_russian_abstract(client, account, db):
    _, _, _, author = account()
    field = Field(code="foreign-test", name="Иностранный материал")
    db.add(field)
    db.commit()
    draft = checked(client.post("/forms", headers=author, json={
        "title": "Foreign article", "type": "article", "language": "en",
        "publication_place": "Journal", "publication_date": str(date.today() + timedelta(days=30)),
        "field": field.name, "print_sheets": 1,
    }), 201)
    response = client.post(f"/forms/{draft['id']}/submit", headers=author,
                           json={"confirm_completeness": True})
    assert response.status_code == 422
    assert "реферат на русском языке" in response.json()["detail"]["missing"]


@pytest.mark.parametrize(("filename", "content", "status"), [
    ("material.pdf", b"%PDF-1.4", 422), ("article.docx", b"invalid archive", 422),
    ("empty.doc", b"", 422),
])
def test_material_upload_rejects_invalid_files(client, account, tmp_path, filename, content, status):
    _, _, _, author = account()
    response = client.post("/files?type=material", files={"file": (filename, content)}, headers=author)
    assert response.status_code == status
    assert not list(tmp_path.iterdir())


def test_word_package_requires_nonempty_document(client, account):
    _, _, _, author = account()
    package = BytesIO()
    with ZipFile(package, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("word/document.xml", "")
    result = client.post("/files?type=material", files={"file": ("article.docx", package.getvalue())},
                         headers=author)
    assert result.status_code == 422


def review_pdf(comment=None):
    writer = PdfWriter()
    writer.add_blank_page(width=595, height=842)
    if comment:
        writer.add_annotation(0, PdfNote(rect=(10, 10, 28, 28), text=comment))
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


@pytest.mark.parametrize("flow", ["accept", "withdraw", "start"])
def test_review_lifecycle_with_documents_and_access_errors(client, db, account, flow, connection, monkeypatch):
    _, _, _, author = account()
    _, _, _, other = account()
    _, _, _, office = account("IECC_secretary")
    _, _, _, admin = account("admin")
    expert_user, _, _, reviewer = account("expert", full_name="Тестовый эксперт")
    _, _, _, unassigned = account("expert")
    field = Field(code="test-field", name="Тестовое направление")
    option = db.query(ReviewOption).filter_by(code="А").one()
    db.add(field)
    db.flush()
    expert = Expert(user_id=expert_user, full_name="Тестовый эксперт", work_position="Эксперт",
                    subdivision="Отдел", fields=[field.id])
    db.add(expert)
    db.commit()

    original_pdf = review_pdf()
    monkeypatch.setattr(material_uploads, "convert_to_pdf", lambda content, suffix: original_pdf)
    objects = {}

    class ReviewBucket:
        def put_object(self, *, Key, Body, **kwargs):
            objects[Key] = Body.read()

        def delete_object(self, *, Key, **kwargs):
            objects.pop(Key, None)

        def head_object(self, *, Key, **kwargs):
            if Key not in objects:
                raise ClientError({"Error": {"Code": "NoSuchKey"}}, "HeadObject")
            return {}

        def get_object(self, *, Key, **kwargs):
            self.head_object(Key=Key)
            payload = objects[Key]
            return {"Body": StreamingBody(BytesIO(payload), len(payload)), "ContentLength": len(payload)}

    storage = FileStorage(ReviewBucket(), "test-bucket")
    monkeypatch.setattr(review_documents, "get_file_storage", lambda: storage)
    monkeypatch.setattr(material_uploads, "get_file_storage", lambda: storage)
    monkeypatch.setattr(material_uploads, "session", lambda: Session(bind=connection, join_transaction_mode="create_savepoint"))

    title = "Тестовый материал"
    article = Document()
    article.add_paragraph(title)
    stream = BytesIO()
    article.save(stream)
    material = stream.getvalue()
    draft = checked(client.post("/forms", json=dict(title=title, type="article", print_sheets=1,
                                field=field.name, publication_place="Журнал",
                                publication_date=str(date.today() + timedelta(days=60))), headers=author), 201)
    path = f"/forms/{draft['id']}"
    job_path = path + "/material-uploads"
    job = checked(client.post(job_path, files={"file": ("article.docx", material)},
                              data={"request_id": str(uuid4()), "revision": draft["revision"]}, headers=author), 202)
    material_uploads.process(db, material_uploads.job_by_id(db, UUID(job["id"])))
    upload = checked(client.get(job_path + "/" + job["id"], headers=author))["file"]
    file_url = f"/files/{upload['id']}"
    assert client.get(file_url, headers=other).status_code == 403
    assert client.get(file_url, headers=reviewer).status_code == 403
    office_path = "/secretary" + path
    assert client.post(office_path + "/accept", headers=office).status_code == 409
    assert checked(client.get("/secretary/forms", headers=office)) == []
    assert client.get(office_path, headers=office).status_code == 404
    assert client.get(file_url, headers=office).status_code == 403
    assert client.post(office_path + "/assign", json={"expert_ids": [expert.id]}, headers=office).status_code == 409
    assert client.post(office_path + "/conclusion", json={"content": "Черновик ЭЗ"}, headers=office).status_code == 409
    cert = checked(client.post(path + "/certificate", json=dict(title=title, material_type="article",
                                 print_sheets=1), headers=author), 201)
    assert client.get(f"/files/{cert['pdf_file_id']}", headers=author).content.startswith(b"%PDF-")
    docx = client.get(f"/files/{cert['docx_file_id']}", headers=author)
    assert docx.status_code == 200
    with ZipFile(BytesIO(docx.content)) as archive:
        assert title in archive.read("word/document.xml").decode()
    certificate = f"{path}/certificate/{cert['id']}"
    scan = {"file": ("scan.pdf", client.get(f"/files/{cert['pdf_file_id']}", headers=author).content)}
    assert client.post(certificate + "/scan", files=scan, headers=author).status_code == 409
    checked(client.post(certificate + "/sign", json={}, headers=author))
    checked(client.post(certificate + "/scan", files=scan, headers=author))
    missing = client.post(path + "/submit", json={}, headers=author)
    assert missing.status_code == 422 and "контактный email автора" in missing.json()["detail"]["missing"]
    checked(client.patch(path, json={"contact": "author@sirius.ru"}, headers=author))
    assert client.post(path + "/submit", json={"confirm_completeness": False}, headers=author).status_code == 422
    assert checked(client.post(path + "/submit", json={}, headers=author))["status"] == "submitted"
    assert client.post(path + "/submit", json={}, headers=author).status_code == 409
    assert [f["id"] for f in checked(client.get("/secretary/forms", headers=office))] == [draft["id"]]
    certificate_file = f"/files/{cert['pdf_file_id']}"
    assert client.get(file_url + "/prepared", headers=office).content == original_pdf
    for submitted_file in (file_url, certificate_file):
        secretary_file = client.get(submitted_file, headers=office)
        assert secretary_file.status_code == 200
        assert secretary_file.headers["cache-control"] == "no-store"
        assert client.get(submitted_file, headers=admin).status_code == 403
    assert client.patch(path, json={"title": "Изменение"}, headers=author).status_code == 409
    card = checked(client.get(office_path, headers=office))
    assert card["contact"] == "author@sirius.ru"
    assert card["certificate"]["id"] == cert["id"]
    inspection = dict(submission_id=card["submission_id"], certificate_id=cert["id"],
                      marks={"word": True}, originals=False, note="Внутренняя отметка")
    saved = checked(client.post(office_path + "/inspection", json=inspection, headers=office))
    assert saved["inspections"][-1]["note"] == inspection["note"]
    for url in (path, path + "/certificate"):
        response = client.get(url, headers=author)
        assert response.status_code == 200 and inspection["note"] not in response.text
    assert client.post(office_path + "/inspection", json=inspection, headers=author).status_code == 403
    assert client.post(office_path + "/inspection", json={**inspection, "marks": {"word": "false"}}, headers=office).status_code == 422
    assert client.post(office_path + "/accept", json=inspection, headers=office).status_code == 409
    reason = "Нужно уточнить место публикации"
    initial = {"event_id": saved["event_id"], "reason": reason}
    for bad in ("", "    ", " а "):
        assert client.post(office_path + "/return", json=dict(initial, reason=bad), headers=office).status_code == 422
    assert checked(client.post(office_path + "/return", json=initial, headers=office))["status"] == "rejected"
    assert client.post(office_path + "/return", json=initial, headers=office).status_code == 409
    assert checked(client.get(path + "/returns", headers=author))[0]["reason"] == reason
    assert client.get(office_path + "/returns", headers=office).status_code == 404
    assert client.get(file_url, headers=office).status_code == 403
    edited = checked(client.patch(path, json={"publication_place": "Другой журнал"}, headers=author))
    assert edited["status"] == "rejected"
    assert reason in edited["status_message"]
    assert checked(client.get("/secretary/forms", headers=office)) == []
    assert edited["invalidated_through"] == cert["version"]
    assert client.post(path + "/submit", json={}, headers=author).status_code == 422
    cert = checked(client.post(path + "/certificate", json=dict(title=title, material_type="article",
                                 print_sheets=1), headers=author), 201)
    certificate = f"{path}/certificate/{cert['id']}"
    checked(client.post(certificate + "/sign", json={}, headers=author))
    scan = {"file": ("scan.pdf", client.get(f"/files/{cert['pdf_file_id']}", headers=author).content)}
    checked(client.post(certificate + "/scan", files=scan, headers=author))
    resubmitted = checked(client.post(path + "/submit", json={}, headers=author))
    assert resubmitted["status"] == "submitted"
    versions = checked(client.get(path, headers=author))["versions"]
    assert [(v["version"], v["data"]["publication_place"], v["certificate_version"]) for v in versions] == [
        (1, "Журнал", 1), (2, "Другой журнал", 2)]
    assert versions[0]["files"][0]["id"] == upload["id"]
    assert not db.scalar(text("SELECT has_table_privilege(current_user, 'form_submissions', 'UPDATE')"))
    assert not checked(client.get(office_path, headers=office))["versions"]
    assert resubmitted["history"][-1]["action"] == "resubmitted"
    assert any(event["action"] == "returned" and event["comment"] == reason
               for event in resubmitted["history"])
    assert [row["id"] for row in checked(client.get("/secretary/forms", headers=office))] == [draft["id"]]
    inspection["marks"] = dict.fromkeys(("word", "scan", "title", "format", "people", "affiliation"), True)
    assert client.post(office_path + "/accept", json=inspection, headers=office).status_code == 409
    current = checked(client.get(office_path, headers=office))
    assert current["version"] == 2
    assert client.post(office_path + "/return", json=initial, headers=office).status_code == 409
    assert checked(client.get("/secretary/forms", headers=office))[0]["version"] == 2
    assert client.patch(path, json={"title": "Изменение после подачи"}, headers=author).status_code == 409
    inspection["submission_id"] = current["submission_id"]
    assert client.post(office_path + "/accept", json=inspection, headers=office).status_code == 409
    inspection["certificate_id"] = cert["id"]
    assert client.post(office_path + "/accept", headers=office).status_code == 409
    withdrawal = path + "/withdraw"
    revision = checked(client.get(path, headers=author))["revision"]
    payload = {"revision": revision}
    assert client.post(withdrawal, json=payload, headers=other).status_code == 404
    assert client.post(withdrawal, json=payload, headers=office).status_code == 403
    assert client.post(withdrawal, json={"revision": revision - 1}, headers=author).status_code == 409
    if flow == "start":
        preview = current["group_preview"]
        assert preview["route"] == "Б" and current["route"] is None
        ids = [expert.id]
        directory = f"/admin/fields/{field.id}/experts"
        assert client.get(directory, headers=office).status_code == 403
        for name in ("Второй эксперт", "Третий эксперт"):
            uid, _, _, _ = account("expert", full_name=name)
            member = Expert(user_id=uid, full_name=name, work_position="Эксперт", subdivision="Отдел")
            db.add(member)
            db.commit()
            ids.append(member.id)
            url = f"{directory}/{member.id}"
            assert client.put(url, json={"enabled": True}, headers=office).status_code == 403
            for enabled in (True, False, True):
                assert checked(client.put(url, json={"enabled": enabled}, headers=admin))["enabled"] == enabled
        assert {e["id"] for e in checked(client.get(directory, headers=admin)) if e["enabled"]} == set(ids)
        start = office_path + "/start"
        data = dict(event_id=current["event_id"], field_id=field.id, inspection=inspection,
                    expert_ids=ids, chair_id=expert.id)
        assert client.post(start, json=data, headers=author).status_code == 403
        assert client.post(start, json=data, headers=office).status_code == 409
        unchanged = checked(client.get(office_path, headers=office))
        assert unchanged["event_id"] == current["event_id"] and unchanged["route"] is None
        assert unchanged["inspections"] == current["inspections"] and not unchanged["assigned_group"]
        checked(client.put(f"/admin/chairs/{expert_user}", headers=admin, json=dict(enabled=True, revision=0)))
        for invalid in ({"event_id": 1}, {"inspection": None}, {"inspection": {**inspection, "marks": {}}}):
            assert client.post(start, json={**data, **invalid}, headers=office).status_code == 409
        started = checked(client.post(start, json=data, headers=office))
        assert started["status"] == "under_review" and started["route"] == "Б"
        assert {e["id"] for e in started["assigned_group"]} == set(ids)
        assert client.post(start, json=data, headers=office).status_code == 409
        assert len(checked(client.get("/expert/assignments", headers=reviewer))) == 1
        return
    if flow == "withdraw":
        form = db.get(Form, draft["id"])
        form.status = FormStatus.VALUES_CHECK
        form.updated_at = datetime.now(timezone.utc)
        db.add(FormEvent(form_id=form.id, actor_id=None,
                         action="verification_started", from_status="submitted",
                         to_status=FormStatus.VALUES_CHECK.value))
        db.commit()
        checking = checked(client.get(path, headers=author))
        assert checking["status"] == "values_check" and "withdraw" in checking["available_actions"]
        payload["revision"] = checking["revision"]
        result = checked(client.post(withdrawal, json=payload, headers=author))
        assert result["status"] == "withdrawn" and len(result["versions"]) == 2
        assert result["history"][-1]["to_status"] == "withdrawn"
        assert client.post(withdrawal, json=payload, headers=author).status_code == 409
        assert client.post(office_path + "/accept", json=inspection, headers=office).status_code == 409
        assert client.get(office_path, headers=office).status_code == 404
        assert checked(client.get("/secretary/forms", headers=office)) == []
        assert client.get(file_url, headers=office).status_code == 404
        assert client.get(file_url, headers=author).status_code == 404
        assert material_uploads.delete_once() and material_uploads.delete_once()
        assert not any(key.startswith(MATERIAL_PREFIX) for key in objects)
        assert checked(client.get("/forms?status=withdrawn", headers=author))[0]["status"] == "withdrawn"
        assert checked(client.get("/forms?status=archived", headers=author)) == []
        return
    assert checked(client.post(office_path + "/accept", json=inspection, headers=office))["status"] == "accepted"
    payload["revision"] = checked(client.get(path, headers=author))["revision"]
    assert client.post(withdrawal, json=payload, headers=author).status_code == 409
    assert client.post(office_path + "/accept", json=inspection, headers=office).status_code == 409
    routing = office_path + "/route"
    robot = Field(code="robot-test", name="Математическая робототехника", route="А")
    disabled = Field(code="inactive-test", name="Закрыто", is_active=False)
    db.add_all([robot, disabled])
    db.commit()
    accepted = checked(client.get(office_path, headers=office))
    assert accepted["route"] is None
    assign = office_path + "/assign"
    assert client.post(assign, json={"expert_ids": [expert.id]}, headers=office).status_code == 409
    assert client.post(assign, json={"expert_ids": [expert.id, expert.id]}, headers=office).status_code == 422
    assert client.post(assign, json={"expert_ids": [True]}, headers=office).status_code == 422
    assert disabled.id not in [f["id"] for f in accepted["active_fields"]]
    choice = dict(field_id=robot.id, event_id=accepted["event_id"])
    assert client.post(routing, json=choice, headers=author).status_code == 403
    assert client.post(routing, json={**choice, "field_id": disabled.id}, headers=office).status_code == 422
    routed = checked(client.post(routing, json=choice, headers=office))
    assert routed["route"] == "А" and routed["field_id"] == robot.id
    mismatch = client.post(assign, json={"expert_ids": [expert.id]}, headers=office)
    assert mismatch.status_code == 409 and "Специализация" in mismatch.text
    assert client.post(routing, json=choice, headers=office).status_code == 409
    choice = dict(field_id=field.id, event_id=routed["event_id"])
    assert checked(client.post(routing, json=choice, headers=office))["route"] == "Б"
    assert checked(client.get(office_path, headers=office))["field_id"] == field.id
    assert client.post(office_path + "/assign", json={"expert_ids": [0]}, headers=office).status_code == 422
    too_small = client.post(assign, json={"expert_ids": [expert.id]}, headers=office)
    assert too_small.status_code == 409 and "минимум 3" in too_small.text
    assert checked(client.get("/expert/assignments", headers=reviewer)) == []
    members = [expert.id]
    colleagues = []
    for name in ("Второй эксперт", "Третий эксперт"):
        uid, _, _, headers = account("expert", full_name=name)
        member = Expert(user_id=uid, full_name=name, work_position="Эксперт",
                        subdivision="Отдел", fields=[field.id])
        db.add(member)
        db.commit()
        members.append(member.id)
        colleagues.append(headers)
    card = checked(client.get(office_path, headers=office))
    selection = card["selection"]
    assert selection["minimum"] == 3 and selection["quorum"] == 2
    assert {item["id"] for item in selection["candidates"]} == set(members)
    assert all(item["load"] == 0 for item in selection["candidates"])
    assert card["assigned_group"] == []
    team = dict(expert_ids=members, event_id=card["event_id"], chair_id=expert.id)
    assert client.post(assign, json=team, headers=office).status_code == 409
    checked(client.put(f"/admin/chairs/{expert_user}", headers=admin, json=dict(enabled=True, revision=0)))
    available = checked(client.get(office_path, headers=office))["selection"]["candidates"]
    assert [item["id"] for item in available if item["chair"]] == [expert.id]
    assert client.post(assign, json={**team, "event_id": 1}, headers=office).status_code == 409
    availability = "/expert/me/availability"
    assert client.get(availability, headers=author).status_code == 403
    assert checked(client.get(availability, headers=reviewer))["directions"] == [field.name]
    def personal(headers, status="ready", urgent=False, reserve=False):
        return client.put(availability, headers=headers, json=dict(
            availability=status, accepts_urgent=urgent, reserve_only=reserve,
        ))
    assert personal(colleagues[0], urgent=True, reserve=True).status_code == 422
    checked(personal(reviewer, reserve=True))
    checked(personal(colleagues[0], urgent=True))
    candidates = checked(client.get(office_path, headers=office))["selection"]["candidates"]
    assert candidates[-1]["id"] == expert.id and candidates[-1]["reserve_only"]
    assert [item["rank"] for item in candidates] == [1, 2, 3]
    checked(personal(colleagues[0]))
    checked(personal(colleagues[1], urgent=True))
    form = db.get(Form, draft["id"])
    original_deadline, original_critical = form.first_disclosure_date, form.is_critical
    form.first_disclosure_date = date.today()
    form.is_critical = False
    db.commit()
    critical_card = checked(client.get(office_path, headers=office))
    assert critical_card["is_critical"]
    assert critical_card["selection"]["candidates"][0]["id"] == members[2]
    form.first_disclosure_date = original_deadline
    form.is_critical = original_critical
    db.commit()
    assert not checked(personal(colleagues[0], status="business_trip"))["can_be_assigned"]
    assert client.post(assign, json=team, headers=office).status_code == 409
    candidates = checked(client.get(office_path, headers=office))["selection"]["candidates"]
    assert members[1] not in {item["id"] for item in candidates}
    checked(personal(colleagues[0], urgent=True))
    assert checked(client.get(availability, headers=reviewer))["reserve_only"]
    for _ in range(2):
        assigned = checked(client.post(assign, json=team, headers=office))
        assert assigned["assigned_expert_ids"] == members
    snapshot = db.execute(text("""
        SELECT c.route, c.minimum, c.quorum, a.user_id FROM form_commissions c
        JOIN chair_authority_events a ON a.id = c.chair_authority_id WHERE c.form_id = :fid
    """), {"fid": draft["id"]}).one()
    assert snapshot == ("Б", 3, 2, expert_user)
    group = checked(client.get(office_path, headers=office))["assigned_group"]
    assert {item["id"] for item in group} == set(members)
    assert [item["id"] for item in group if item["chair"]] == [expert.id]
    assert not any(item["completed"] for item in group)
    assert not db.scalar(text("SELECT has_table_privilege(current_user, 'form_commissions', 'UPDATE')"))
    assert not db.scalar(text("SELECT has_table_privilege(current_user, 'form_commissions', 'DELETE')"))
    assert client.post(assign, json={**team, "chair_id": members[-1]}, headers=office).status_code == 409
    rows = checked(client.get("/expert/assignments", headers=reviewer))
    assert len(rows) == 1 and rows[0]["form_id"] == draft["id"]
    assert rows[0]["title"] == draft["title"] and rows[0]["is_chair"]
    assert not checked(client.get("/expert/assignments", headers=colleagues[0]))[0]["is_chair"]
    task = f"/expert/assignments/{rows[0]['assignment_id']}"
    detail = checked(client.get(task, headers=reviewer))
    assert detail["is_chair"] and "contact" not in detail["form"]
    assert "student" in detail["form"] and "russian_title" in detail["form"]
    assert "author@sirius.ru" not in client.get(task, headers=reviewer).text
    assert client.get(task, headers=unassigned).status_code == 404
    assert client.get(file_url, headers=unassigned).status_code == 403
    assert client.get(file_url, headers=reviewer).status_code == 403
    preview = client.get(file_url, params={"preview": True}, headers=reviewer)
    assert preview.status_code == 200 and preview.content == material
    assert preview.headers["content-disposition"].startswith("inline;")
    assert preview.headers["cache-control"] == "no-store"
    document = task + f"/documents/{upload['id']}/review"
    assert client.get(document, headers=unassigned).status_code == 404
    hints = client.get(document + "/hints", headers=reviewer)
    assert hints.status_code == 200 and hints.json()["pages"] == 1 and hints.json()["hints"] == []
    assert "требуют проверки" in hints.json()["notice"]
    assert client.get(document + "/hints", headers=unassigned).status_code == 404
    assert client.get(document + "/pdf", headers=reviewer).content == original_pdf
    revisions = [review_pdf("Первый"), review_pdf("Второй"), review_pdf("Третий")]
    for index, content in enumerate(revisions):
        saved_pdf = checked(client.put(document, headers=reviewer, data={"expected_version": index},
                                        files={"file": ("draft.pdf", content)}))
        assert saved_pdf["version"] == index + 1
    assert [row["version"] for row in checked(client.get(document, headers=reviewer))] == [3, 2]
    assert sum(key.startswith(REVIEW_PREFIX) for key in objects) == 2
    assert client.get(document + "/pdf", headers=reviewer).content == revisions[-1]
    assert client.get(document + "/pdf?version=2", headers=reviewer).content == revisions[-2]
    assert client.get(document + "/pdf?version=1", headers=reviewer).status_code == 404
    assert client.get(file_url + "/prepared", headers=author).content == original_pdf
    assert client.get(file_url + "/prepared", headers=other).status_code == 404
    missing_object = next(key for key, content in objects.items() if content == revisions[-1])
    del objects[missing_object]
    assert client.get(document + "/pdf", headers=reviewer).status_code == 404
    assert client.get(document + "/pdf?version=2", headers=reviewer).content == revisions[-2]
    restored = checked(client.put(document, headers=reviewer, data={"expected_version": 3},
                                 files={"file": ("draft.pdf", revisions[-2])}))
    assert restored == {"version": 4, "previous_version": 2}
    assert [row["version"] for row in checked(client.get(document, headers=reviewer))] == [4, 2]
    assert client.put(document, headers=reviewer, data={"expected_version": 2},
                      files={"file": ("draft.pdf", original_pdf)}).status_code == 409
    assert client.put(task + "/review", json={"option_ids": [0], "submit": True}, headers=reviewer).status_code == 422
    catalog = checked(client.get("/expert/review-options", headers=reviewer))
    assert set("АБВГДЕЖ") <= {item["code"] for item in catalog}
    opinion = dict(option_ids=[option.id], decision="А", reason="Проверено", wording={"А": option.label})
    assert checked(client.get(task, headers=reviewer))["review_draft"] is None
    opinion["expected_updated_at"] = None
    saved = checked(client.put(task + "/review", json=opinion, headers=reviewer))
    assert saved["status"] == "draft"
    assert client.put(task + "/review", json=opinion, headers=reviewer).status_code == 409
    draft_opinion = checked(client.get(task, headers=reviewer))["review_draft"]
    assert draft_opinion == dict(decision="А", missing="", option_ids=[option.id], reason="Проверено", updated_at=saved["updated_at"])
    assert client.get(task, headers=unassigned).status_code == 404
    assert client.get(task, headers=office).status_code == 403
    opinion["expected_updated_at"] = draft_opinion["updated_at"]
    assert checked(client.get(office_path, headers=office))["opinions"] == []
    assert client.put(task + "/review", json=dict(opinion, submit=True), headers=reviewer).status_code == 422
    opinion["confirmed"] = True
    for changes, status in [({"reason": " "}, 422), ({"wording": {"А": "устарело"}}, 409),
                            ({"decision": "В"}, 422)]:
        assert client.put(task + "/review", json=dict(opinion, submit=True, **changes), headers=reviewer).status_code == status
    assert client.put(task + "/review", json=dict(opinion, submit=True), headers=reviewer).status_code == 422
    opinion["document_confirmed"] = True
    assert client.put(task + "/review", json=dict(opinion, submit=True, document_versions={upload["id"]: 2}),
                      headers=reviewer).status_code == 409
    current_pdf = db.scalar(text("SELECT object_id FROM review_document_versions WHERE assignment_id=:id AND version=4"),
                            {"id": rows[0]["assignment_id"]})
    key = f"{REVIEW_PREFIX}{expert_user}/{current_pdf}"
    backup = objects.pop(key)
    assert client.put(task + "/review", json=dict(opinion, submit=True, document_versions={upload["id"]: 4}),
                      headers=reviewer).status_code == 409
    objects[key] = backup
    assert checked(client.put(task + "/review", json=dict(opinion, submit=True, document_versions={upload["id"]: 4}),
                              headers=reviewer))["status"] == "submitted"
    assert client.put(task + "/review", json=opinion, headers=reviewer).status_code == 404
    assert client.get(file_url, params={"preview": True}, headers=reviewer).status_code == 403
    for headers in colleagues:
        assert checked(client.get(path, headers=author))["status"] == "under_review"
        assignments = checked(client.get("/expert/assignments", headers=headers))
        assert len(assignments) == 1
        prefix = f"/expert/assignments/{assignments[0]['assignment_id']}"
        assert client.get(prefix + f"/documents/{upload['id']}/review/pdf", headers=headers).content == original_pdf
        checked(client.put(prefix + f"/documents/{upload['id']}/review", headers=headers,
                           data={"expected_version": 0}, files={"file": ("draft.pdf", original_pdf)}))
        assert checked(client.put(prefix + "/review", json=dict(
            opinion, expected_updated_at=None, submit=True, document_versions={upload["id"]: 1}),
            headers=headers))["status"] == "submitted"
    assert checked(client.get(path, headers=author))["status"] == "awaiting_approvement"
    opinions = checked(client.get(office_path, headers=office))["opinions"]
    assert len(opinions) == 3 and opinions[0]["version"] == 2
    assert opinions[0]["opinion"]["wording"] == {"А": option.label}
    proposal = checked(client.get(office_path, headers=office))["conclusion_proposal"]["text"]
    assert title in proposal and proposal.count(option.label) == 1
    assert all(len(item["documents"]) == 1 for item in opinions)
    review_pdf_url = office_path + "/review-documents/" + opinions[0]["documents"][0]["id"]
    assert client.get(review_pdf_url, headers=office).content == revisions[-2]
    assert client.get(review_pdf_url, headers=author).status_code == 403
    assert client.get(review_pdf_url, headers=colleagues[0]).status_code == 403
    assert "opinions" not in checked(client.get(path, headers=author))
    assert not db.scalar(text("SELECT has_table_privilege(current_user, 'opinion_records', 'UPDATE,DELETE')"))
    for version in (1, 2):
        result = checked(client.post(office_path + "/conclusion", json={"content": "Черновик ЭЗ"}, headers=office))
        assert result["version"] == version and result["status"] == "draft"
    assert [d["version"] for d in checked(client.get(office_path, headers=office))["conclusion_drafts"]] == [2, 1]
    with connection.begin_nested() as return_scenario:
        assert all(not item["documents"] for item in checked(client.get(path + "/returns", headers=author)))
        review_card = checked(client.get(office_path, headers=office))
        event = review_card["event_id"]
        assert len(review_card["review_documents"]) == 3
        preview = office_path + "/review-documents/" + review_card["review_documents"][0]["id"]
        assert client.get(preview, headers=office).content in (revisions[-2], original_pdf)
        assert client.get(preview, headers=author).status_code == 403
        assert client.get(preview, headers=unassigned).status_code == 403
        assert checked(client.post(office_path + "/return", json={"reason": "Замечания комиссии",
                                   "event_id": event, "share_documents": True},
                                   headers=office))["status"] == "rejected"
        returned = checked(client.get(path + "/returns", headers=author))[0]["documents"]
        assert client.get(preview, headers=office).status_code == 404
        assert len(returned) == 3 and all(file["expert"] is None for file in returned)
        assert "Тестовый эксперт" not in client.get(path + "/returns", headers=author).text
        received = []
        for file in returned:
            url = path + "/returned-documents/" + file["id"]
            assert client.get(url, headers=other).status_code == 404
            assert client.get(url, headers=reviewer).status_code == 403
            saved_pdf = client.get(url, headers=author)
            assert saved_pdf.status_code == 200 and saved_pdf.headers["cache-control"] == "no-store"
            received.append(saved_pdf.content)
        assert sorted(received) == sorted([revisions[-2], original_pdf, original_pdf])
        count = db.scalar(text("SELECT count(*) FROM form_assignments WHERE form_id=:form AND status='replaced'"),
                          {"form": draft["id"]})
        assert count == len(members)
        current_author = checked(client.get(path, headers=author))
        assert not any(e["actor_id"] == expert_user for e in current_author["history"])
        replacement = checked(client.post(job_path, headers=author, files={"file": ("revision.docx", material)},
            data={"request_id": str(uuid4()), "revision": current_author["revision"],
                  "replace_file_id": upload["id"]}), 202)
        assert checked(client.get(path, headers=author))["files"][0]["id"] == upload["id"]
        with Session(bind=connection, join_transaction_mode="create_savepoint") as worker:
            material_uploads.process(worker, material_uploads.job_by_id(worker, UUID(replacement["id"])))
        revised = checked(client.get(job_path + "/" + replacement["id"], headers=author))["file"]
        assert revised["id"] != upload["id"]
        reopened = checked(client.get(path, headers=author))
        assert reopened["files"][0]["id"] == revised["id"]
        assert reopened["versions"][-1]["files"][0]["id"] == upload["id"]
        assert client.get(file_url, headers=author).content == material
        assert client.post(path + "/submit", json={}, headers=author).status_code == 422
        corrected = checked(client.post(path + "/certificate", json=dict(title=title, material_type="article",
                            print_sheets=1), headers=author), 201)
        cert_path = f"{path}/certificate/{corrected['id']}"
        checked(client.post(cert_path + "/sign", json={}, headers=author))
        pdf = client.get(f"/files/{corrected['pdf_file_id']}", headers=author).content
        checked(client.post(cert_path + "/scan", files={"file": ("new.pdf", pdf)}, headers=author))
        checked(client.post(path + "/submit", json={}, headers=author))
        current = checked(client.get(office_path, headers=office))
        assert current["files"][0]["id"] == revised["id"]
        assert client.get(file_url, headers=office).status_code == 403
        assert current["version"] == 3 and not current["opinions"]
        assert current["repeat_group"]["chair_id"] == team["chair_id"]
        assert len(current["previous_opinions"]) == 3
        assert client.post(office_path + "/return", json={"reason": reason, "event_id": event},
                           headers=office).status_code == 409
        intake = dict(inspection, submission_id=current["submission_id"], certificate_id=corrected["id"])
        changed = dict(team, field_id=field.id, event_id=current["event_id"], inspection=intake,
                       chair_id=next(member for member in members if member != expert.id))
        assert client.post(office_path + "/start", headers=office, json=changed).status_code == 409
        with connection.begin_nested() as denied:
            grant = db.scalar(text("SELECT max(id) FROM chair_authority_events WHERE user_id=:uid"),
                              {"uid": expert_user})
            checked(client.put(f"/admin/chairs/{expert_user}", headers=admin, json=dict(enabled=False, revision=grant)))
            assert checked(client.get(office_path, headers=office))["repeat_group"]["issue"]
            assert client.post(office_path + "/accept", headers=office, json=intake).status_code == 409
            assert checked(client.get(path, headers=author))["status"] == "submitted"
            denied.rollback()
        accepted_again = checked(client.post(office_path + "/accept", headers=office, json=intake))
        assert accepted_again["status"] == "under_review"
        assert client.post(office_path + "/accept", headers=office, json=intake).status_code == 409
        group = checked(client.get(office_path, headers=office))["assigned_group"]
        assert len(group) == len(members)
        assert {item["id"] for item in group} == set(members)
        fresh = checked(client.get("/expert/assignments", headers=reviewer))
        assert len(fresh) == 1 and fresh[0]["assignment_id"] != rows[0]["assignment_id"]
        assert checked(client.get(f"/expert/assignments/{fresh[0]['assignment_id']}", headers=reviewer))["document_versions"] == {}
        assert len(checked(client.get(path + "/returns", headers=author))[0]["documents"]) == 3
        for cycle in (3, 4):
            if cycle == 4:
                again = checked(client.get(office_path, headers=office))
                assert checked(client.post(office_path + "/return", headers=office, json={
                    "reason": "Уточнить рекомендации", "event_id": again["event_id"]
                }))["status"] == "rejected"
                history = checked(client.get(path + "/returns", headers=author))
                assert len(history) == 3 and not history[0]["documents"] and len(history[1]["documents"]) == 3
                assert checked(client.post(path + "/submit", json={}, headers=author))["id"] == draft["id"]
                incoming = checked(client.get(office_path, headers=office))
                assert incoming["repeat_group"]["chair_id"] == team["chair_id"]
                checked(client.post(office_path + "/accept", headers=office,
                                    json=dict(intake, submission_id=incoming["submission_id"])))
            for index, headers in enumerate([reviewer, *colleagues]):
                current = checked(client.get(office_path, headers=office))
                assert current["version"] == cycle and current["status"] == "under_review"
                assert len(current["opinions"]) == index
                assert len(current["previous_opinions"]) == 3 * (cycle - 2)
                assert {m["id"] for m in current["assigned_group"]} == set(members)
                assert client.post(office_path + "/conclusion", headers=office,
                                   json={"content": "Рано"}).status_code == 409
                active = checked(client.get("/expert/assignments", headers=headers))
                assert len(active) == 1
                prefix = f"/expert/assignments/{active[0]['assignment_id']}"
                card = checked(client.get(prefix, headers=headers))
                assert card["submission_version"] == cycle and not card["document_versions"]
                assert len(card["previous_opinions"]) == cycle - 2 and card["review_draft"] is None
                assert card["form"]["files"][0]["id"] == revised["id"]
                checked(client.put(prefix + f"/documents/{revised['id']}/review", headers=headers,
                                   data={"expected_version": 0}, files={"file": ("draft.pdf", original_pdf)}))
                checked(client.put(prefix + "/review", headers=headers, json=dict(
                    opinion, expected_updated_at=None, submit=True, document_versions={revised["id"]: 1})))
            result = checked(client.get(office_path, headers=office))
            assert result["status"] == "awaiting_approvement" and len(result["opinions"]) == 3
        assert client.post(office_path + "/conclusion", headers=office, json={
            "content": "Из предыдущей подачи", "event_id": event
        }).status_code == 409
        draft_result = checked(client.post(office_path + "/conclusion", headers=office,
                                           json={"content": "Итог", "event_id": result["event_id"]}))
        revision = draft_result["version"]
        edition = checked(client.post(office_path + "/registration", headers=office, json={
            "version": revision, "number": "ЭЗ-04", "registered_on": str(date.today())
        }))
        assert edition["document"]["chair"] == expert_user and len(edition["document"]["members"]) == 3
        assert len(checked(client.get("/expert/conclusions", headers=reviewer))[0]["previous_opinions"]) == 6
        assert not checked(client.get("/expert/conclusions", headers=colleagues[0]))[0]["previous_opinions"]
        sign = f"/expert/conclusions/{draft['id']}"
        approve = {"version": revision, "action": "approve"}
        assert client.post(sign, json=approve, headers=reviewer).status_code == 409
        for headers in [reviewer, *colleagues]:
            checked(client.post(sign, json=dict(approve, action="agree"), headers=headers))
        checked(client.post(sign, json=approve, headers=reviewer))
        assert checked(client.get(path, headers=author))["status"] == "approved"
        return_scenario.rollback()
    register = office_path + "/registration"
    data = {"version": 2, "number": "ЭЗ-01", "registered_on": str(date.today())}
    assert client.post(register, json=data, headers=author).status_code == 403
    assert client.post(register, json=dict(data, version=1), headers=office).status_code == 409
    edition = checked(client.post(register, json=data, headers=office))
    assert edition == checked(client.post(register, json=data, headers=office))
    assert edition["document"]["chair"] == expert_user
    assert client.post(office_path + "/conclusion", json={"content": "Подмена"}, headers=office).status_code == 409
    sign = f"/expert/conclusions/{draft['id']}"
    approve = {"version": 2, "action": "approve"}
    agree = {"version": 2, "action": "agree"}
    assert client.post(sign, json=agree, headers=unassigned).status_code == 404
    assert client.get(path + "/conclusion/2/pdf", headers=author).status_code == 404
    registry_path = office_path + "/registry"
    archive = dict(version=2, action="archive")
    assert client.post(registry_path, headers=office, json=archive).status_code == 409
    assert client.get(office_path + "/conclusion/2/pdf", headers=office).status_code == 404
    assert not checked(client.get("/secretary/registry", headers=office))
    assert client.post(sign, json=dict(agree, version=1), headers=reviewer).status_code == 409
    assert client.post(sign, json=dict(agree, action="disagree"), headers=reviewer).status_code == 422
    with connection.begin_nested() as scenario:
        checked(client.post(sign, json=dict(agree, action="disagree", reason="Нужна проверка"), headers=reviewer))
        assert client.post(sign, json=agree, headers=colleagues[0]).status_code == 409
        assert client.post(sign, json=approve, headers=reviewer).status_code == 409
        assert client.get(path + "/conclusion/2/pdf", headers=author).status_code == 404
        external = f"/forms/{draft['id']}/external"
        office_card = checked(client.get(office_path, headers=office))
        waiting = checked(client.post(external, headers=office, json={
            "event_id": office_card["event_id"], "stage": "waiting", "note": "Нет единого мнения",
            "recipient": "Ответственный автор"
        }))
        assert waiting["stage"] == "waiting"
        assert client.get(office_path, headers=office).status_code == 200
        assert client.post(external, headers=author, json={"event_id": 1, "stage": "feu"}).status_code == 403
        assert client.post(f"/secretary/forms/{draft['id']}/external-result", headers=office,
                           data={"event_id": 1, "note": "Преждевременно"},
                           files={"file": ("result.pdf", original_pdf, "application/pdf")}).status_code == 409
        author_card = checked(client.get(path, headers=author))
        po = checked(client.post(external, headers=author, json={
            "event_id": author_card["revision"], "stage": "po", "note": "СЗ подготовлена", "reference": "СЗ-01"
        }))
        assert po["stage"] == "po"
        for stage, note in (("feu", "Согласовано"), ("cispt", "Согласовано"),
                            ("approved", "Согласовано"), ("sent", "Материалы направлены")):
            state_card = checked(client.get(office_path, headers=office))
            step = checked(client.post(external, headers=office, json={
                "event_id": state_card["event_id"], "stage": stage, "note": note,
            }))
            assert step["stage"] == stage
        sent_card = checked(client.get(office_path, headers=office))
        result_url = f"/secretary/forms/{draft['id']}/external-result"
        result = client.post(result_url, headers=office, data={
            "event_id": sent_card["event_id"], "note": "Дополнительная проверка завершена"
        }, files={"file": ("result.pdf", original_pdf, "application/pdf")})
        assert result.status_code == 200, result.text
        assert client.get(path, headers=author).json()["status"] == "under_review"
        assert client.get(f"/forms/{draft['id']}/external-result", headers=reviewer).content == original_pdf
        assert client.get(f"/forms/{draft['id']}/external-result", headers=unassigned).status_code == 403
        assert client.get(f"/forms/{draft['id']}/external-result", headers=office).status_code == 200
        scenario.rollback()
    for headers in [reviewer, *colleagues]:
        assert checked(client.get("/expert/conclusions", headers=headers))[0]["version"] == 2
        assert client.post(sign, json=approve, headers=reviewer).status_code == 409
        result = checked(client.post(sign, json=agree, headers=headers))
        assert checked(client.post(sign, json=agree, headers=headers)) == result
    assert client.post(sign, json=approve, headers=colleagues[0]).status_code == 403
    assert client.post(sign, json=approve, headers=office).status_code == 403
    with connection.begin_nested() as scenario:
        checked(client.put(f"/admin/chairs/{expert_user}", headers=admin,
                           json=dict(enabled=False, revision=edition["document"]["grant_id"])))
        assert client.post(sign, json=approve, headers=reviewer).status_code == 403
        scenario.rollback()
    final = checked(client.post(sign, json=approve, headers=reviewer))
    assert len(final["marks"]) == 4
    assert checked(client.post(sign, json=approve, headers=reviewer)) == final
    approved = checked(client.get(path, headers=author))
    assert approved["status"] == "approved" and approved["conclusion"]["version"] == 2
    assert "ЭЗ-01" in approved["conclusion"]["content"]
    assert client.get(path + "/conclusion/2/docx", headers=other).status_code == 404
    assert client.get(path + "/conclusion/1/pdf", headers=author).status_code == 404
    assert client.get(path + "/conclusion/2/pdf", headers=author).content.startswith(b"%PDF")
    docx = client.get(path + "/conclusion/2/docx", headers=author)
    assert "ЭЗ-01" in Document(BytesIO(docx.content)).paragraphs[0].text
    for denied in (author, admin, reviewer):
        assert client.get("/secretary/registry", headers=denied).status_code == 403
        assert client.post(registry_path, headers=denied, json=archive).status_code == 403
        assert client.get(office_path + "/conclusion/2/pdf", headers=denied).status_code == 403
    assert client.post(registry_path, headers=office, json=dict(archive, version=1)).status_code == 409
    assert client.get(office_path + "/conclusion/2/pdf", headers=office).content.startswith(b"%PDF")
    entry, = checked(client.get("/secretary/registry", headers=office))
    assert entry["number"] == "ЭЗ-01" and len(entry["signatures"]) == 3 and not entry["delivery"]
    repeat = dict(original_id=draft["id"], changes="Новые данные")
    with connection.begin_nested() as pre_archive:
        linked = checked(client.post("/forms", json=repeat, headers=author), 201)
        assert linked["original_id"] == draft["id"] and linked["status"] == "draft"
        assert checked(client.get(path, headers=author))["conclusion"] == approved["conclusion"]
        pre_archive.rollback()
    for method in ("failed", "manual", "manual", "archive", "archive"):
        checked(client.post(registry_path, headers=office, json=dict(archive, action=method)))
    assert client.post(registry_path, headers=office, json=dict(archive, action="scan")).status_code == 409
    entry, = checked(client.get("/secretary/registry", headers=office))
    assert entry["status"] == "archived" and entry["delivery"] == "conclusion_manual"
    assert int(entry["retain_until"][:4]) == int(entry["archived_at"][:4]) + 3
    archived = checked(client.get(path, headers=author))
    assert archived["status"] == "archived" and archived["conclusion"] == approved["conclusion"]
    events = [item["action"] for item in archived["history"]]
    assert events.count("conclusion_archive") == events.count("conclusion_manual") == 1
    assert client.get(path + "/conclusion/2/pdf", headers=author).content.startswith(b"%PDF")
    assert client.get(path + "/conclusion/2/pdf", headers=other).status_code == 404
    assert client.post("/forms", json=repeat, headers=other).status_code == 404
    assert client.post("/forms", json=dict(repeat, changes=" "), headers=author).status_code == 422
    new = checked(client.post("/forms", json=repeat, headers=author), 201)
    assert new["status"] == "draft" and new["original_id"] == draft["id"] and not new["files"]
    new_path = f"/forms/{new['id']}"
    assert client.patch(new_path, json={"original_id": None}, headers=author).status_code == 409
    assert client.patch(new_path, json={"file_ids": [upload["id"]]}, headers=author).status_code == 422
    assert checked(client.get(new_path, headers=author))["conclusion"] is None
    assert checked(client.get(path, headers=author))["conclusion"] == approved["conclusion"]


def test_coauthors_remain_scoped_to_the_current_form(client, account):
    _, _, _, author = account()
    person = {"full_name": "Вымышленный соавтор", "organization": "Учебная организация"}
    first = checked(client.post("/forms", json={"coauthors": [person]}, headers=author), 201)
    second = checked(client.post("/forms", json={"coauthors": [person]}, headers=author), 201)
    first_person = first["coauthors"][0]
    assert first_person["id"] != second["coauthors"][0]["id"]
    updated = checked(client.patch(f"/forms/{first['id']}", json={"coauthors": [first_person]}, headers=author))
    assert updated["coauthors"] == [first_person]
    assert checked(client.get(f"/forms/{second['id']}", headers=author))["coauthors"] == second["coauthors"]


def test_assignment_rejects_a_conflicted_committee_member(client, db, account):
    author_id, _, _, _ = account()
    _, _, _, office = account("IECC_secretary")
    expert_user, _, _, _ = account("expert", full_name="Вымышленный редактор")
    field = Field(code="conflict-case", name="Проверка состава")
    form = Form(author_id=author_id, title="Проверка состава", editor="  Вымышленный   РЕДАКТОР  ",
                type="article", publication_place="Учебный журнал", publication_date=date.today(),
                field=field, status=FormStatus.ACCEPTED)
    expert = Expert(user_id=expert_user, full_name="Вымышленный редактор",
                    work_position="Эксперт", subdivision="Отдел")
    db.add_all([form, expert])
    db.commit()

    expert.fields = [field.id]
    db.add(FormEvent(form_id=form.id, action="route_b"))
    db.commit()
    response = client.post(f"/secretary/forms/{form.id}/assign", headers=office, json={"expert_ids": [expert.id]})
    assert response.status_code == 409 and "редактора" in response.text
    db.refresh(form)
    assert form.status == FormStatus.ACCEPTED
    assert not form.assignments


def test_commission_limits_are_independent_and_fail_closed(monkeypatch):
    from app.main import commission_limits
    from fastapi import HTTPException

    monkeypatch.setenv("COMMISSION_A_MINIMUM", "5")
    monkeypatch.setenv("COMMISSION_A_QUORUM", "4")
    monkeypatch.setenv("COMMISSION_B_MINIMUM", "3")
    monkeypatch.setenv("COMMISSION_B_QUORUM", "2")
    assert commission_limits("А") == (5, 4)
    assert commission_limits("Б") == (3, 2)
    for invalid in ("0", "6", "invalid"):
        monkeypatch.setenv("COMMISSION_A_QUORUM", invalid)
        with pytest.raises(HTTPException) as error:
            commission_limits("А")
        assert error.value.status_code == 503


def test_chair_authority_requires_admin_and_is_revoked_on_block(client, db, account):
    uid, _, _, expert = account("expert")
    _, _, _, admin = account("admin")
    _, _, _, secretary = account("IECC_secretary")
    url = f"/admin/chairs/{uid}"
    grant = {"revision": 0, "enabled": True}
    assert client.put(url, json=grant, headers=admin).status_code == 409
    db.add(Expert(user_id=uid, full_name="Эксперт", work_position="Эксперт", subdivision="Отдел"))
    db.commit()
    for actor in (secretary, expert):
        assert client.get("/admin/chairs", headers=actor).status_code == 403
        assert client.put(url, json=grant, headers=actor).status_code == 403
    assert checked(client.put(url, json=grant, headers=admin))["enabled"]
    assert client.put(url, json=grant, headers=admin).status_code == 409
    def state():
        return next(x for x in checked(client.get("/admin/chairs", headers=admin)) if x["id"] == uid)
    assert state()["enabled"]
    for status in ("blocked", "active"):
        checked(client.patch(f"/admin/users/{uid}/status", json={"status": status}, headers=admin))
    assert not state()["enabled"]
    assert not db.scalar(text("SELECT has_table_privilege(current_user, 'chair_authority_events', 'DELETE')"))
    assert not db.scalar(text("SELECT has_table_privilege(current_user, 'chair_authority_events', 'UPDATE')"))


def test_private_author_fields_round_trip_and_partial_updates(client, account):
    _, _, _, author = account()
    _, _, _, other = account()
    invalid = {"contact": "employee@example.com"}
    assert client.post("/forms", json=invalid, headers=author).status_code == 422
    private = dict(student=True, contact="student@example.com", supervisor="Учебный Руководитель",
                   language="en", russian_title="Перевод")
    coauthor = dict(full_name="Второй Автор", student=True, organization="Университет")
    created = checked(client.post("/forms", json=dict(private, coauthors=[coauthor]), headers=author), 201)
    path = f"/forms/{created['id']}"
    assert client.get(path, headers=other).status_code == 404
    assert client.patch(path, json={"student": False}, headers=author).status_code == 422
    checked(client.patch(path, json={"title": "Article", "revision": created["revision"]}, headers=author))
    assert client.patch(path, json={"title": "Stale", "revision": created["revision"]}, headers=author).status_code == 409
    assert client.post(path + "/submit", json={"revision": created["revision"]}, headers=author).status_code == 409
    saved = checked(client.get(path, headers=author))
    assert all(saved[key] == value for key, value in private.items())
    assert saved["coauthors"][0]["student"] is True
    assert "student@example.com" not in client.get("/forms", headers=author).text
    assert checked(client.patch(path, json={"coauthors": []}, headers=author))["coauthors"] == []
