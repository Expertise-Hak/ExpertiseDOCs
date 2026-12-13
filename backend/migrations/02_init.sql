CREATE TABLE fields (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE material_types (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE return_reasons (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE review_options (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code VARCHAR(100) UNIQUE NOT NULL,
    label VARCHAR(500) NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INT NOT NULL DEFAULT 0
);

ALTER TABLE experts
ADD COLUMN user_id BIGINT UNIQUE REFERENCES users(id);
ADD COLUMN fields_id BIGINT[] REFERENCES fields(id);
DROP TYPE fields;

ALTER TABLE experts
ALTER COLUMN fields BIGINT[] REFERENCES fields(id);

ALTER TYPE form_status ADD VALUE IF NOT EXISTS 'values_check';
ALTER TYPE form_status ADD VALUE IF NOT EXISTS 'accepted';
ALTER TYPE form_status ADD VALUE IF NOT EXISTS 'awaiting_approvement';
ALTER TYPE form_status ADD VALUE IF NOT EXISTS 'archived';

ALTER TABLE forms
ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
ADD COLUMN submitted_at TIMESTAMPTZ,
ADD COLUMN is_critical BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN critical_since TIMESTAMPTZ;

ALTER TABLE forms
ALTER COLUMN field_id BIGINT REFERENCES fields(id);

ALTER TABLE forms
ADD CONSTRAINT form_complete
CHECK (
    status NOT IN (
        'submitted',
        'values_check',
        'accepted',
        'under_review',
        'awaiting_approvement',
        'approved',
        'archived'
    )
    OR (
        author_id IS NOT NULL
        AND type IS NOT NULL
        AND publication_place IS NOT NULL
        AND publication_date IS NOT NULL
        AND field_id IS NOT NULL
    )
);

CREATE TYPE assignment_status AS ENUM ('active', 'completed', 'replaced', 'cancelled');

CREATE TABLE form_assignments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id BIGINT NOT NULL REFERENCES forms(id) ON DELETE RESTRICT,
    expert_id BIGINT NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
    assigned_by BIGINT NOT NULL REFERENCES users(id),
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status assignment_status NOT NULL DEFAULT 'active'
);

CREATE INDEX ix_assignments_form ON form_assignments(form_id);
CREATE INDEX ix_assignments_expert ON form_assignments(expert_id);

CREATE TYPE review_status AS ENUM ('draft', 'submitted', 'withdrawn');

CREATE TABLE expert_reviews (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    assignment_id BIGINT NOT NULL UNIQUE REFERENCES form_assignments(id) ON DELETE RESTRICT,
    checkbox 
    reason TEXT,
    status review_status NOT NULL DEFAULT 'draft',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_at TIMESTAMPTZ,
);

CREATE TABLE expert_review_options (
    review_id BIGINT NOT NULL REFERENCES expert_reviews(id) ON DELETE CASCADE,
    option_id BIGINT NOT NULL REFERENCES review_options(id) ON DELETE RESTRICT,
    PRIMARY KEY (review_id, option_id)
);

CREATE TABLE form_returns (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id BIGINT NOT NULL REFERENCES forms(id) ON DELETE RESTRICT,
    secretary_id BIGINT NOT NULL REFERENCES users(id),
    reason_id BIGINT REFERENCES return_reasons(id),
    comment TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ
);

CREATE TYPE conclusion_status AS ENUM ('draft', 'submitted', 'confirmed', 'rejected');

CREATE TABLE final_conclusions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id BIGINT NOT NULL REFERENCES forms(id) ON DELETE RESTRICT,
    version INT NOT NULL DEFAULT 1,
    prepared_by BIGINT NOT NULL REFERENCES users(id),
    content TEXT,
    status conclusion_status NOT NULL DEFAULT 'draft',
    confirmed_by BIGINT REFERENCES users(id),
    confirmed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    document_file_id BIGINT REFERENCES files(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(form_id, version)
);

CREATE TABLE committee (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    experts_id BIGINT[] NOT NULL REFERENCES experts(id),
    chairman_id BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);