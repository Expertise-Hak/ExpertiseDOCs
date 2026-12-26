CREATE TABLE form_submissions (
    form_id BIGINT NOT NULL REFERENCES forms(id) ON DELETE RESTRICT,
    version INTEGER NOT NULL CHECK (version > 0),
    submitted_at TIMESTAMPTZ NOT NULL,
    certificate_version INTEGER NOT NULL CHECK (certificate_version > 0),
    data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object'),
    files JSONB NOT NULL CHECK (jsonb_typeof(files) = 'array'),
    PRIMARY KEY (form_id, version)
);
