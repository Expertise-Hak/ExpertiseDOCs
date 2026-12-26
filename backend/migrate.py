import os
from contextlib import closing
from pathlib import Path

import psycopg2
from psycopg2 import sql

MIGRATIONS = Path(__file__).with_name("migrations")

# PostgreSQL previously ran these files when it initialized the volume.
LEGACY_OBJECTS = {
    "01_init.sql": ("roles", "users", "experts", "forms", "files", "coauthors"),
    "02_init.sql": (
        "fields", "material_types", "return_reasons", "review_options",
        "form_assignments", "expert_reviews", "expert_review_options",
        "form_returns", "final_conclusions", "committee",
    ),
    "03_init.sql": (
        "form_events", "author_certificates", "certificate_audit",
        "ix_certificate_audit_certificate_created",
    ),
}
LEGACY_COLUMNS = {
    "01_init.sql": ("forms.author_id", "forms.status"),
    "02_init.sql": (
        "forms.field_id", "experts.legacy_fields", "files.storage_path", "files.uploaded_by",
    ),
    "03_init.sql": ("forms.title",),
}


def record_legacy_migrations(cursor):
    previous_exists = True
    cursor.execute(
        "SELECT table_name || '.' || column_name FROM information_schema.columns "
        "WHERE table_schema = 'public'"
    )
    columns = {row[0] for row in cursor.fetchall()}
    for name, objects in LEGACY_OBJECTS.items():
        expected_columns = set(LEGACY_COLUMNS[name])
        cursor.execute(
            "SELECT to_regclass('public.' || object_name) IS NOT NULL "
            "FROM unnest(%s::text[]) AS object_name",
            (list(objects),),
        )
        present = [row[0] for row in cursor.fetchall()]
        if not any(present) and not columns.intersection(expected_columns):
            previous_exists = False
            continue
        if not previous_exists or not all(present) or not expected_columns.issubset(columns):
            raise RuntimeError(f"Incomplete legacy schema at {name}. Check the database before migrating.")
        if name == "01_init.sql":
            cursor.execute(
                "SELECT count(*) FROM roles "
                "WHERE code IN ('author', 'IECC_secretary', 'expert', 'admin')"
            )
            if cursor.fetchone()[0] != 4:
                raise RuntimeError("The legacy database is missing roles from 01_init.sql.")
        cursor.execute("INSERT INTO schema_migrations (filename) VALUES (%s)", (name,))
        print(f"Recorded existing migration {name}", flush=True)


def migrate():
    with closing(psycopg2.connect(os.environ["DATABASE_URL"], connect_timeout=5)) as connection:
        with connection, connection.cursor() as cursor:
            cursor.execute("SET search_path TO public")
            # A session lock serializes startup, including the commits between migrations.
            cursor.execute("SELECT pg_advisory_lock(691734280516)")
            cursor.execute("SELECT to_regclass('public.schema_migrations')")
            if cursor.fetchone()[0] is None:
                cursor.execute("""
                    CREATE TABLE schema_migrations (
                        filename text PRIMARY KEY,
                        applied_at timestamptz NOT NULL DEFAULT now()
                    )
                """)
                record_legacy_migrations(cursor)
            cursor.execute("SELECT filename FROM schema_migrations")
            applied = {row[0] for row in cursor.fetchall()}

        for migration in sorted(MIGRATIONS.glob("*.sql")):
            if migration.name in applied:
                continue
            print(f"Applying migration {migration.name}", flush=True)
            with connection, connection.cursor() as cursor:
                cursor.execute(migration.read_text(encoding="utf-8"))
                cursor.execute("INSERT INTO schema_migrations (filename) VALUES (%s)", (migration.name,))

        api_user = os.getenv("API_DB_USER")
        if api_user:
            with connection, connection.cursor() as cursor:
                cursor.execute(sql.SQL(
                    "REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER "
                    "ON TABLE public.schema_migrations FROM {}"
                ).format(sql.Identifier(api_user)))

                cursor.execute(sql.SQL(
                    "REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER "
                    "ON TABLE public.chair_authority_events, public.form_commissions, public.form_submissions, public.opinion_records, "
                    "public.registered_conclusions, public.conclusion_confirmations, public.audit_logs FROM {}"
                ).format(sql.Identifier(api_user)))


if __name__ == "__main__":
    migrate()
