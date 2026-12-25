CREATE TABLE auth_sessions (
    id VARCHAR(36) PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_id VARCHAR(36) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX ix_auth_sessions_user_expiry ON auth_sessions (user_id, expires_at);
