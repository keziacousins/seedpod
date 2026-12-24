"""0010_costs.sql (DR-0075): additive columns on a populated v9 database, its reverse, and old rows through
the repositories."""

from __future__ import annotations

import shutil

from sqlalchemy import text

from seedpod.data.database import Database
from seedpod.data.migrate import MIGRATIONS_DIR, migrate
from seedpod.data.repositories import ClusterRepository, InstanceRepository
from seedpod.data.uow import UnitOfWork

T = "2026-08-01T00:00:00Z"
_FILE = "0010_costs.sql"


def _v9(tmp_path):
    d = tmp_path / "migrations-v9"
    d.mkdir()
    for f in sorted(MIGRATIONS_DIR.glob("000[1-9]_*.sql")):
        shutil.copy(f, d / f.name)
    db = Database(f"sqlite:///{tmp_path / 't.db'}")
    migrate(db.engine, migrations_dir=d)
    with db.engine.begin() as conn:
        conn.execute(text("INSERT INTO api_keys (key_hash, username, created_at) VALUES ('h', 'u', :t)"), {"t": T})
        conn.execute(
            text(
                "INSERT INTO clusters (id, name, slug, environment, status, provider, cost_per_hour, total_cost,"
                " created_at, updated_at) VALUES ('c1', 'n', 's', 'e', 'active', 'digitalocean', 0, 0, :t, :t)"
            ),
            {"t": T},
        )
        conn.execute(
            text(
                "INSERT INTO instances (id, slug, provider, environment, template, size, status, owner_key_id,"
                " lease_seconds, expires_at, hard_expires_at, hourly_price, vcpu, memory_mb, created_at, updated_at)"
                " VALUES ('i1', 'box', 'digitalocean', 'e', 't', 's', 'active', 1, 60, :t, :t, 0.0833, 4, 8192, :t, :t)"
            ),
            {"t": T},
        )
    return db, d


def _columns(conn, table):
    return [r[1] for r in conn.exec_driver_sql(f"PRAGMA table_info({table})")]


def _upgrade(db, d):
    shutil.copy(MIGRATIONS_DIR / _FILE, d / _FILE)
    migrate(db.engine, migrations_dir=d)


async def test_old_rows_read_as_not_known(tmp_path):
    db, d = _v9(tmp_path)
    _upgrade(db, d)
    with db.engine.begin() as conn:
        assert conn.exec_driver_sql("PRAGMA user_version").scalar() == 10
        assert conn.exec_driver_sql("PRAGMA foreign_key_check").all() == []
    async with UnitOfWork(db)() as tx:
        cluster = ClusterRepository().get(tx, "c1")
        assert (cluster.hourly_price, cluster.price_estimated, cluster.size_vcpu) == (None, False, None)
        instance = InstanceRepository().get(tx, "i1")
        assert (instance.hourly_price, instance.size_vcpu, instance.size_disk_gb) == (0.0833, None, None)


def test_the_reverse_sql_restores_version_9(tmp_path):
    db, d = _v9(tmp_path)
    with db.engine.begin() as conn:
        before = (_columns(conn, "clusters"), _columns(conn, "instances"))
    _upgrade(db, d)
    header = (MIGRATIONS_DIR / _FILE).read_text().split("BEGIN;")[0]
    reverse = "".join(
        line.removeprefix("--").strip() + "\n" for line in header.splitlines() if "DROP COLUMN" in line or "PRAGMA" in line
    )
    with db.engine.begin() as conn:
        conn.connection.driver_connection.executescript(reverse)
        assert (_columns(conn, "clusters"), _columns(conn, "instances")) == before
        assert conn.exec_driver_sql("PRAGMA user_version").scalar() == 9
