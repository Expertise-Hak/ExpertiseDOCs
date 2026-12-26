INSERT INTO material_types(code, name, is_active) VALUES
    ('article', 'Статья', TRUE),
    ('theses', 'Тезисы', TRUE),
    ('presentation', 'Презентационный материал', TRUE)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE fields
    ADD COLUMN route VARCHAR(1) NOT NULL DEFAULT 'Б'
        CHECK (route IN ('А', 'Б'));
UPDATE fields
SET route = 'А'
WHERE lower(regexp_replace(btrim(name), '[[:space:]]+', ' ', 'g')) = 'математическая робототехника';

ALTER TABLE forms
    ADD COLUMN type_label_snapshot VARCHAR(255),
    ADD COLUMN field_name_snapshot VARCHAR(255),
    ADD COLUMN field_route_snapshot VARCHAR(1) CHECK (field_route_snapshot IN ('А', 'Б'));

UPDATE forms SET type = CASE lower(trim(type))
    WHEN 'статья' THEN 'article' WHEN 'article' THEN 'article'
    WHEN 'тезисы' THEN 'theses' WHEN 'theses' THEN 'theses'
    WHEN 'презентация' THEN 'presentation'
    WHEN 'презентационный материал' THEN 'presentation'
    ELSE type END;
UPDATE forms f SET type_label_snapshot = m.name
FROM material_types m WHERE f.type = m.code AND f.type_label_snapshot IS NULL;
UPDATE forms f SET field_name_snapshot = d.name, field_route_snapshot = d.route
FROM fields d WHERE f.field_id = d.id;

ALTER TABLE experts
    ADD COLUMN absence_from DATE,
    ADD COLUMN absence_to DATE,
    ADD CONSTRAINT expert_absence_dates_valid CHECK (
        absence_from IS NULL OR absence_to IS NULL OR absence_from <= absence_to
    );

CREATE TABLE commission_settings (
    route VARCHAR(1) PRIMARY KEY CHECK (route IN ('А', 'Б')),
    minimum INTEGER NOT NULL CHECK (minimum >= 1),
    quorum INTEGER NOT NULL CHECK (quorum >= 1 AND quorum <= minimum)
);
INSERT INTO commission_settings(route, minimum, quorum) VALUES ('А', 3, 2), ('Б', 3, 2);

CREATE TABLE audit_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
    action VARCHAR(100) NOT NULL,
    object_type VARCHAR(100),
    object_id VARCHAR(100),
    ip_address VARCHAR(64),
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_logs_created ON audit_logs(created_at DESC, id DESC);
CREATE INDEX ix_audit_logs_actor_created ON audit_logs(actor_id, created_at DESC);
CREATE INDEX ix_audit_logs_action_created ON audit_logs(action, created_at DESC);

CREATE FUNCTION prevent_audit_log_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_update
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

CREATE TABLE document_templates (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(100) NOT NULL,
    name VARCHAR(255) NOT NULL,
    content TEXT NOT NULL,
    version INTEGER NOT NULL CHECK (version > 0),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(code, version)
);
CREATE UNIQUE INDEX one_active_document_template
    ON document_templates(code) WHERE is_active;

INSERT INTO document_templates(code, name, content, version, is_active)
VALUES
    ('author_certificate', 'Авторская справка',
     'АВТОРСКАЯ СПРАВКА\nВид материала: {{material_type}}\nНазвание: {{title}}\n{{russian_title_line}}\nАвторы:\n{{authors}}\nОбъем: {{print_sheets}} печатных листов\nЯзык материала: {{language}}\nМесто публикации/раскрытия: {{publication_place}}\n{{first_disclosure_line}}\n{{publication_date_line}}\n{{signature_block}}\nДата подписания: __________________',
     1, TRUE),
    ('final_conclusion', 'Итоговое экспертное заключение', '{{document}}', 1, TRUE);
