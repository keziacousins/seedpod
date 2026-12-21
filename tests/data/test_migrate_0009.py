"""0009_instance_provider_size.sql (DR-0061): one nullable column on a populated v8 database, its reverse, and a row from
before the migration still working through the repository."""

from __future__ import annotations

import shutil

from sqlalchemy import text

from seedpod.core.records import InstanceStatus
from seedpod.data.database import Database
from seedpod.data.migrate import MIGRATIONS_DIR, migrate
from seedpod.data.repositories import InstanceRepository
from seedpod.data.uow import UnitOfWork

T = "2026-08-01T00:00:00Z"


def _v8(tmp_path):
    d = tmp_path / "migrations-v8"
    d.mkdir()
    for f in sorted(MIGRATIONS_DIR.glob("000[1-8]_*.sql")):
        shutil.copy(f, d / f.name)
    db = Database(f"sqlite:///{tmp_path / 't.db'}")
    migrate(db.engine, migrations_dir=d)
    with db.engine.begin() as conn:
        conn.execute(text("INSERT INTO api_keys (key_hash, username, created_at) VALUES ('h', 'u', :t)"), {"t": T})
        conn.execute(
            text(
                "INSERT INTO instances (id, slug, provider, environment, template, size, status, owner_key_id,"
                " lease_seconds, expires_at, hard_expires_at, hourly_price, vcpu, memory_mb, created_at, updated_at)"
                " VALUES ('i1', 'box', 'digitalocean', 'e', 't', 's', 'active', 1, 60, :t, :t, 0.0833, 4, 8192, :t, :t)"
            ),
            {"t": T},
        )
    return db, d


def test_it_adds_a_null_column_and_the_reverse_sql_removes_it(tmp_path):
    db, d = _v8(tmp_path)
    shutil.copy(MIGRATIONS_DIR / "0009_instance_provider_size.sql", d / "0009_instance_provider_size.sql")
    migrate(db.engine, migrations_dir=d)
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql("PRAGMA user_version").scalar() == 9
        assert conn.execute(text("SELECT slug, provider_size FROM instances")).all() == [("box", None)]
        conn.execute(text("UPDATE instances SET provider_size = 's-4vcpu-8gb'"))  # the column takes a value

    with db.engine.begin() as conn:  # the reverse SQL from the file's header
        conn.connection.driver_connection.executescript("ALTER TABLE instances DROP COLUMN provider_size; PRAGMA user_version = 8;")
        assert "provider_size" not in [r[1] for r in conn.exec_driver_sql("PRAGMA table_info(instances)")]


async def test_a_row_from_before_the_migration_loads_and_keeps_its_price_when_persisted(tmp_path):
    """A NULL provider_size reads as no size, and a persist never blanks the price (COALESCE)."""
    db, d = _v8(tmp_path)
    shutil.copy(MIGRATIONS_DIR / "0009_instance_provider_size.sql", d / "0009_instance_provider_size.sql")
    migrate(db.engine, migrations_dir=d)
    repo, uow = InstanceRepository(), UnitOfWork(db)
    async with uow() as tx:
        row = repo.get(tx, "i1")
        assert (row.provider_size, row.hourly_price) == (None, 0.0833)
        record = repo.load(tx, "i1")
        assert (record.provider_size, record.hourly_price, record.state) == (None, 0.0833, InstanceStatus.ACTIVE)
