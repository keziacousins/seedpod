-- 0009_instance_provider_size.sql — DR-0061 decision 5: the droplet size an instance actually uses.
--
-- A DigitalOcean template size can have equivalents, so the droplet made may not be the size the
-- template names first. The column holds the droplet's own size slug. It is NULL for a row born before
-- this migration, for a tart instance, and until the create step reports it; every reader treats NULL as
-- "not known". `size` stays the template's name for the size. `hourly_price` already exists: it holds the
-- highest price of the size and its equivalents at admission, then the price of the size used.
-- To reverse it: `ALTER TABLE instances DROP COLUMN provider_size; PRAGMA user_version = 8;`

ALTER TABLE instances ADD COLUMN provider_size TEXT;
PRAGMA user_version = 9;
