-- 0008_instance_secret_names.sql — DR-0057 decision 6: the boot secrets a request named.
--
-- A JSON list of secret NAMES, never values. `instance.boot` reads each value from the secret store
-- in the instance's environment when it runs. NULL for a row born before this migration, and read
-- as no secrets.
-- To reverse it: `ALTER TABLE instances DROP COLUMN secret_names; PRAGMA user_version = 7;`

ALTER TABLE instances ADD COLUMN secret_names TEXT;
PRAGMA user_version = 8;
