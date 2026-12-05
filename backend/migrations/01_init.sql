CREATE TABLE roles (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    code text UNIQUE NOT NULL,
    description text NOT NULL
);

CREATE TYPE user_status AS ENUM ('active', 'blocked');

CREATE TABLE users (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name text NOT NULL,
    role_id INT REFERENCES roles(id) ON DELETE RESTRICT,
    email text UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    status user_status NOT NULL DEFAULT 'active',
    last_login timestamp with time zone
);

CREATE TYPE expert_status AS ENUM ('available', 'vacation', 'business_trip', 'inactive');

CREATE TABLE experts (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name text NOT NULL,
    work_position text NOT NULL,
    subdivision text NOT NULL,
    fields text[] NOT NULL,
    status expert_status NOT NULL,
    substitute INT REFERENCES experts(id) ON DELETE RESTRICT,
    load INT NOT NULL
);

CREATE TABLE forms (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    type text NOT NULL,
    coauthors_id bigint[],
    publication_place text NOT NULL,
    publication_date date NOT NULL,
    field text NOT NULL,
    files_id bigint[] NOT NULL
);

CREATE TYPE file_type AS ENUM ('material', 'research', 'theses');

CREATE TABLE files (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL,
    type file_type NOT NULL,
    size int NOT NULL,
    checksum text NOT NULL
);

CREATE TABLE coauthors (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    full_name text NOT NULL,
    organization text NOT NULL,
    work_position text NOT NULL
);

INSERT INTO roles (code, description)
VALUES
    ('author', 'Автор'),
    ('IECC_secretary', 'Секретарь КВЭК'),
    ('expert', 'Эксперт'),
    ('admin', 'Администратор');