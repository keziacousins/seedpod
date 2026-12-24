-- 0010_costs.sql — DR-0075: what a cluster or an instance costs, and the size it got.
--
-- A cluster records the price per hour of its machine; NULL means not known, never free.
-- `price_estimated` is 1 for a price that `seedpod-bootstrap backfill-prices` worked out later.
-- The `size_*` columns are the figures of the size that was really made; the size's name is already in
-- `clusters.provider_config.size` and `instances.provider_size`. An instance has `hourly_price` already.
-- The old `cost_per_hour` and `total_cost` columns stay and are no longer read.
-- Additive. To reverse it:
--   ALTER TABLE clusters DROP COLUMN hourly_price; ALTER TABLE clusters DROP COLUMN price_estimated;
--   ALTER TABLE clusters DROP COLUMN size_vcpu; ALTER TABLE clusters DROP COLUMN size_memory_mb;
--   ALTER TABLE clusters DROP COLUMN size_disk_gb; ALTER TABLE instances DROP COLUMN size_vcpu;
--   ALTER TABLE instances DROP COLUMN size_memory_mb; ALTER TABLE instances DROP COLUMN size_disk_gb;
--   PRAGMA user_version = 9;

BEGIN;

ALTER TABLE clusters ADD COLUMN hourly_price REAL;
ALTER TABLE clusters ADD COLUMN price_estimated INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN size_vcpu INTEGER;
ALTER TABLE clusters ADD COLUMN size_memory_mb INTEGER;
ALTER TABLE clusters ADD COLUMN size_disk_gb INTEGER;
ALTER TABLE instances ADD COLUMN size_vcpu INTEGER;
ALTER TABLE instances ADD COLUMN size_memory_mb INTEGER;
ALTER TABLE instances ADD COLUMN size_disk_gb INTEGER;

PRAGMA user_version = 10;
COMMIT;
