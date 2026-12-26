CREATE TABLE registered_conclusions (
    form_id bigint NOT NULL REFERENCES forms(id),
    version integer NOT NULL CHECK (version > 0),
    number text NOT NULL CHECK (btrim(number) <> ''),
    registered_on date NOT NULL,
    registered_by bigint NOT NULL REFERENCES users(id),
    registered_at timestamptz NOT NULL DEFAULT now(),
    document jsonb NOT NULL,
    PRIMARY KEY (form_id, version)
);
CREATE UNIQUE INDEX conclusion_number_unique ON registered_conclusions(lower(number));
CREATE TABLE conclusion_confirmations (
    form_id bigint NOT NULL,
    version integer NOT NULL,
    actor_id bigint NOT NULL REFERENCES users(id),
    actor_name text NOT NULL,
    action text NOT NULL CHECK (action IN ('agree', 'disagree', 'approve')),
    reason text NOT NULL DEFAULT '',
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    FOREIGN KEY (form_id, version) REFERENCES registered_conclusions(form_id, version),
    CHECK (action <> 'disagree' OR btrim(reason) <> '')
);
CREATE UNIQUE INDEX conclusion_member_vote ON conclusion_confirmations(form_id, version, actor_id)
    WHERE action <> 'approve';
CREATE UNIQUE INDEX conclusion_one_approval ON conclusion_confirmations(form_id, version)
    WHERE action = 'approve';
