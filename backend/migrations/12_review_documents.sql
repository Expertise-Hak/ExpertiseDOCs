CREATE TABLE review_document_versions (
    assignment_id bigint NOT NULL REFERENCES form_assignments(id),
    source_file_id bigint NOT NULL REFERENCES files(id),
    version integer NOT NULL CHECK (version > 0),
    object_id uuid NOT NULL UNIQUE,
    owner_id bigint NOT NULL REFERENCES users(id),
    filename text NOT NULL,
    opinion_version integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (assignment_id, source_file_id, version),
    FOREIGN KEY (assignment_id, opinion_version) REFERENCES opinion_records(assignment_id, version)
);

CREATE TABLE returned_review_documents (
    return_id bigint NOT NULL REFERENCES form_returns(id),
    object_id uuid NOT NULL REFERENCES review_document_versions(object_id),
    PRIMARY KEY (return_id, object_id)
);

CREATE TABLE review_document_deletions (
    object_id uuid PRIMARY KEY,
    owner_id bigint NOT NULL,
    retry_after timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX review_document_deletions_due ON review_document_deletions(retry_after);

ALTER TABLE form_returns ADD COLUMN legacy_reviews_without_pdf integer NOT NULL DEFAULT 0;

ALTER TABLE form_commissions ADD COLUMN submission_version integer NOT NULL DEFAULT 0;
UPDATE form_commissions c SET submission_version = coalesce((
    SELECT max(version) FROM form_submissions s WHERE s.form_id=c.form_id
), 0);
ALTER TABLE form_commissions DROP CONSTRAINT form_commissions_pkey;
ALTER TABLE form_commissions ADD PRIMARY KEY (form_id, submission_version);
