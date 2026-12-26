ALTER TYPE form_status ADD VALUE IF NOT EXISTS 'external';
CREATE TABLE external_review_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id bigint NOT NULL, submission_version integer NOT NULL,
    FOREIGN KEY(form_id, submission_version) REFERENCES form_commissions(form_id, submission_version),
    actor_id bigint NOT NULL REFERENCES users(id),
    stage text NOT NULL CHECK (stage IN ('waiting','po','feu','cispt','approved','returned','sent','result')),
    note text NOT NULL, recipient text NOT NULL, reference text NOT NULL,
    file_id bigint REFERENCES files(id), created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX external_review_by_version ON external_review_events(form_id,submission_version,id DESC);
