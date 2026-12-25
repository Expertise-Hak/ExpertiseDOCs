from pathlib import Path

from sqlalchemy import text


def test_migrations_applied_exactly_once():
    from app.database import engine

    migrations = Path(__file__).resolve().parents[1] / "migrations"
    expected = sorted(path.name for path in migrations.glob("*.sql"))
    assert expected
    with engine.connect() as db:
        assert list(db.scalars(text("SELECT filename FROM schema_migrations ORDER BY filename"))) == expected
        assert db.scalar(text(
            "SELECT count(*) FROM roles WHERE code IN ('author', 'admin', 'IECC_secretary', 'expert')"
        )) == 4
