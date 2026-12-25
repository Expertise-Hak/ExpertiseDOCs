ALTER TABLE forms ADD COLUMN deleted_at timestamptz;

ALTER TABLE files
    ADD COLUMN material_form_id bigint REFERENCES forms(id),
    ADD COLUMN original_object_id uuid UNIQUE,
    ADD COLUMN pdf_object_id uuid UNIQUE,
    ADD COLUMN deleted_at timestamptz,
    ADD CONSTRAINT material_s3_location CHECK (
        (material_form_id IS NULL AND original_object_id IS NULL AND pdf_object_id IS NULL)
        OR (material_form_id IS NOT NULL AND original_object_id IS NOT NULL AND pdf_object_id IS NOT NULL)
    );
CREATE INDEX material_files_by_form ON files(material_form_id) WHERE material_form_id IS NOT NULL;

CREATE TABLE material_uploads (
    id uuid PRIMARY KEY,
    form_id bigint NOT NULL REFERENCES forms(id),
    owner_id bigint NOT NULL REFERENCES users(id),
    name text NOT NULL,
    checksum text NOT NULL,
    replace_file_id bigint REFERENCES files(id),
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'processing', 'succeeded', 'failed')),
    stage text NOT NULL DEFAULT 'upload' CHECK (stage IN ('upload', 'conversion', 'storage', 'attachment')),
    payload bytea,
    attempt_id uuid,
    original_object_id uuid,
    pdf_object_id uuid,
    file_id bigint REFERENCES files(id),
    error_code text,
    error_message text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((state IN ('queued', 'processing')) = (payload IS NOT NULL)),
    CHECK ((state = 'succeeded') = (file_id IS NOT NULL)),
    CHECK ((state = 'failed') = (error_code IS NOT NULL AND error_message IS NOT NULL))
);
CREATE UNIQUE INDEX one_active_material_upload ON material_uploads(form_id) WHERE state IN ('queued', 'processing');
CREATE INDEX pending_material_uploads ON material_uploads(created_at) WHERE state IN ('queued', 'processing');

CREATE TABLE material_object_deletions (
    object_id uuid PRIMARY KEY,
    owner_id bigint NOT NULL REFERENCES users(id),
    repeat_delete boolean NOT NULL DEFAULT false,
    retry_after timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX material_object_deletions_due ON material_object_deletions(retry_after);
