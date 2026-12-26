"""The ordinary rollback fixture cannot model two independent transactions."""
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from threading import Barrier
from uuid import uuid4

from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from app.database import engine
from app.main import accept_form, withdraw_form
from app.schemes import FormWithdrawal, IntakeCheck
from app.tables import (AuthorCertificate, Field, FileType, Form, FormEvent,
                        FormStatus, Role, StoredFile, User)


def test_parallel_accept_and_withdraw(connection):
    # connection fixture checks that the database is disposable before any writes.
    token = uuid4().hex
    with Session(engine, expire_on_commit=False) as db:
        def actor(role):
            return User(full_name="Тест", email=f"{role}-{token}@example.com",
                        role_id=db.scalar(select(Role.id).where(Role.code == role)),
                        password_hash="disabled")
        author, secretary = actor("author"), actor("IECC_secretary")
        field = Field(code=token, name=token)
        db.add_all([author, secretary, field])
        db.flush()
        files = [StoredFile(name=kind.value, type=kind, size=1, checksum=uuid4().hex,
                            uploaded_by=author.id) for kind in
                 (FileType.MATERIAL, FileType.CERTIFICATE, FileType.CERTIFICATE, FileType.CERTIFICATE_SCAN)]
        db.add_all(files)
        db.flush()
        now = datetime.now(timezone.utc)
        form = Form(author_id=author.id, status=FormStatus.SUBMITTED, field_id=field.id,
                    title=token, type="article", print_sheets=1, publication_place="Журнал",
                    publication_date=date.today(), submitted_at=now, files_id=[files[0].id])
        db.add(form)
        db.flush()
        event = FormEvent(form_id=form.id, actor_id=author.id, action="submitted")
        cert = AuthorCertificate(form_id=form.id, version=1, title=token, material_type="article",
                                 print_sheets=1, pdf_file_id=files[1].id, docx_file_id=files[2].id,
                                 scan_file_id=files[3].id, signed_by=author.id, signed_at=now)
        db.add_all([event, cert])
        db.commit()

    ready = Barrier(2, timeout=10)

    def invoke(handler, payload, actor):
        with Session(engine) as session:
            session.execute(text("SET LOCAL lock_timeout = '5s'"))
            ready.wait()
            try:
                return handler(form.id, payload, session, actor)["status"]
            except HTTPException as error:
                assert error.status_code == 409
                return "conflict"

    try:
        inspection = IntakeCheck(submission_id=event.id, certificate_id=cert.id, originals=True,
                                 marks=dict.fromkeys(("word", "scan", "title", "format", "people", "affiliation"), True))
        with ThreadPoolExecutor(max_workers=2) as pool:
            accept = pool.submit(invoke, accept_form, inspection, secretary)
            withdraw = pool.submit(invoke, withdraw_form, FormWithdrawal(revision=event.id), author)
            results = accept.result(), withdraw.result()
        assert results in (("accepted", "conflict"), ("conflict", "withdrawn"))
        with Session(engine) as db:
            actions = db.scalars(select(FormEvent.action).where(FormEvent.form_id == form.id)
                                 .order_by(FormEvent.id)).all()
            assert actions == ["submitted", "accepted" if results[0] == "accepted" else "withdrawn"]
    finally:
        with engine.begin() as conn:
            conn.execute(delete(Form).where(Form.id == form.id))
            conn.execute(delete(StoredFile).where(StoredFile.id.in_([item.id for item in files])))
            conn.execute(delete(Field).where(Field.id == field.id))
            conn.execute(delete(User).where(User.id.in_([author.id, secretary.id])))
