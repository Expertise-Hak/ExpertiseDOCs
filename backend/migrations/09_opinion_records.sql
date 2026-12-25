-- Append only. Drafts are private, confirmations include the original wording.
CREATE TABLE opinion_records (
    assignment_id bigint NOT NULL,
    form_id bigint NOT NULL REFERENCES forms(id),
    actor_id bigint NOT NULL REFERENCES users(id),
    version integer NOT NULL CHECK (version > 0),
    recorded_at timestamptz NOT NULL,
    confirmed boolean NOT NULL,
    opinion jsonb NOT NULL CHECK (jsonb_typeof(opinion) = 'object'),
    PRIMARY KEY (assignment_id, version)
);
CREATE UNIQUE INDEX one_confirmed_opinion ON opinion_records (assignment_id) WHERE confirmed;
CREATE INDEX confirmed_opinions_by_form ON opinion_records (form_id) WHERE confirmed;
