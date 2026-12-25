ALTER TABLE form_author_details
    ADD COLUMN original_id BIGINT REFERENCES forms(id) ON DELETE RESTRICT,
    ADD COLUMN changes TEXT NOT NULL DEFAULT '',
    ADD CONSTRAINT repeat_details_valid CHECK (
        (original_id IS NULL AND changes = '') OR
        (original_id IS NOT NULL AND original_id <> form_id AND btrim(changes) <> '')
    );
CREATE INDEX repeat_forms_by_original ON form_author_details(original_id) WHERE original_id IS NOT NULL;
