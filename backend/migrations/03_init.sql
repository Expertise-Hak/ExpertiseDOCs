ALTER TABLE forms
    ADD COLUMN title VARCHAR(1000),
    ADD COLUMN author_organization VARCHAR(500),
    ADD COLUMN editor VARCHAR(255),
    ADD COLUMN print_sheets NUMERIC(8, 2),
    ADD COLUMN first_disclosure_date DATE;

ALTER TYPE file_type ADD VALUE IF NOT EXISTS 'abstract';
ALTER TYPE file_type ADD VALUE IF NOT EXISTS 'certificate';
ALTER TYPE file_type ADD VALUE IF NOT EXISTS 'certificate_scan';

CREATE TABLE form_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id BIGINT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    from_status VARCHAR(50),
    to_status VARCHAR(50),
    comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_form_events_form_created ON form_events(form_id, created_at, id);

CREATE TABLE author_certificates (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id BIGINT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    version INT NOT NULL,
    material_type VARCHAR(100) NOT NULL,
    title VARCHAR(1000) NOT NULL,
    russian_title VARCHAR(1000),
    print_sheets NUMERIC(8, 2) NOT NULL,
    pdf_file_id BIGINT NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
    docx_file_id BIGINT NOT NULL REFERENCES files(id) ON DELETE RESTRICT,
    all_authors_are_students BOOLEAN NOT NULL DEFAULT FALSE,
    supervisor_full_name VARCHAR(255),
    signed_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    signed_by_name VARCHAR(255),
    signed_at TIMESTAMPTZ,
    scan_file_id BIGINT REFERENCES files(id) ON DELETE RESTRICT,
    scan_uploaded_at TIMESTAMPTZ,
    generation_ms INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(form_id, version)
);
CREATE INDEX ix_author_certificates_form ON author_certificates(form_id);

CREATE TABLE certificate_audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    certificate_id BIGINT NOT NULL REFERENCES author_certificates(id) ON DELETE CASCADE,
    actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    event VARCHAR(50) NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ix_certificate_audit_certificate_created ON certificate_audit(certificate_id, created_at, id);
