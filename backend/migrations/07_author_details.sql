CREATE TABLE form_author_details (
    form_id BIGINT PRIMARY KEY REFERENCES forms(id) ON DELETE CASCADE,
    contact VARCHAR(254),
    student BOOLEAN NOT NULL DEFAULT false,
    student_coauthors BIGINT[] NOT NULL DEFAULT '{}',
    supervisor VARCHAR(255) NOT NULL DEFAULT '',
    russian_title VARCHAR(1000) NOT NULL DEFAULT '',
    invalidated_through INT NOT NULL DEFAULT 0 CHECK (invalidated_through >= 0)
);
