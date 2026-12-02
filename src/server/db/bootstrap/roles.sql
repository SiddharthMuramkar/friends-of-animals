-- FOA's three database logins (#306, #316). Run by `pnpm db:bootstrap` as
-- the Neon project's owner role (neondb_owner: CREATEROLE and CREATEDB, not
-- a superuser), on any database of the branch, BEFORE the first migration.
-- Idempotent; a rerun changes nothing a migration narrowed.
--
--   foa_migrator  owns the database and everything in it; runs migrations
--                 through the direct (unpooled) endpoint, never at runtime.
--   foa_app       the website, through the pooled endpoint: rows only.
--   foa_worker    background work, through the pooled endpoint: what
--                 foa_app may do, plus the retention deletions the
--                 migrations grant it by name (0072).
--
-- Roles made here, in SQL, are plain roles. Roles made in the Neon Console
-- or API join neon_superuser, so never use those for the app or worker.
-- Passwords are set by the bootstrap script, not in this file.

DO $$
DECLARE
  name text;
BEGIN
  FOREACH name IN ARRAY ARRAY['foa_migrator', 'foa_app', 'foa_worker'] LOOP
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = name) THEN
      EXECUTE format('CREATE ROLE %I', name);
    END IF;
  END LOOP;
END;
$$;

-- CREATE ROLE already leaves out SUPERUSER, REPLICATION and BYPASSRLS, and a
-- non-superuser may not name them, so only these are (re)stated.
ALTER ROLE foa_migrator WITH LOGIN NOCREATEDB NOCREATEROLE INHERIT;
ALTER ROLE foa_app WITH LOGIN NOCREATEDB NOCREATEROLE INHERIT;
ALTER ROLE foa_worker WITH LOGIN NOCREATEDB NOCREATEROLE INHERIT;

-- Time limits per role. Neon's pooler logs in to Postgres as the client's
-- role, so they hold through transaction pooling too.
-- The website's statements stop after 15 s and an idle transaction after
-- 60 s. A worker batch may run 60 s but waits at most 10 s for a lock.
-- Migrations may run as long as they need but give up after 30 s waiting
-- for a lock, rather than queue the website behind them.
-- A website transaction ends within a minute, a worker's within three
-- (its function's longest run): a Vercel Function frozen halfway through
-- sending a query leaves its session waiting for the rest, which neither
-- timeout above ends, and that session kept Neon from sleeping (#324).
ALTER ROLE foa_app SET statement_timeout = '15s';
ALTER ROLE foa_app SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE foa_app SET transaction_timeout = '60s';
ALTER ROLE foa_worker SET statement_timeout = '60s';
ALTER ROLE foa_worker SET lock_timeout = '10s';
ALTER ROLE foa_worker SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE foa_worker SET transaction_timeout = '180s';
ALTER ROLE foa_migrator SET statement_timeout = 0;
ALTER ROLE foa_migrator SET lock_timeout = '30s';

-- The worker does what the website does, through foa_app's rights.
GRANT foa_app TO foa_worker;

-- The owner role may act as foa_migrator (to create the database for it and
-- set up its default privileges) but does not inherit its rights.
GRANT foa_migrator TO CURRENT_USER WITH INHERIT FALSE, SET TRUE;
