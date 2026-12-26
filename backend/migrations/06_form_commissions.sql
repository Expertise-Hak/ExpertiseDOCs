CREATE TABLE form_commissions (
    form_id BIGINT PRIMARY KEY REFERENCES forms(id),
    chair_authority_id BIGINT NOT NULL REFERENCES chair_authority_events(id),
    assigned_by BIGINT NOT NULL REFERENCES users(id),
    route TEXT NOT NULL CHECK (route IN ('А', 'Б')),
    minimum INTEGER NOT NULL CHECK (minimum >= 1),
    quorum INTEGER NOT NULL CHECK (quorum BETWEEN 1 AND minimum),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
