-- Rights inside FOA's database (#306, #316). Run by `pnpm db:bootstrap` as
-- foa_migrator (the database's owner), connected to the database, after
-- roles.sql and BEFORE the first migration. Idempotent.

-- Only FOA's logins connect. No TEMP for anyone but the owner: temporary
-- tables don't survive transaction pooling. Timestamps read as UTC, as on
-- the old server.
DO $$
BEGIN
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  -- session_user: the owner role running this (neondb_owner), which a
  -- rerun connects as.
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO foa_app, foa_worker, %I',
    current_database(), session_user
  );
  EXECUTE format(
    'ALTER DATABASE %I SET timezone TO %L', current_database(), 'UTC'
  );
END;
$$;

-- `public` belongs to pg_database_owner, i.e. foa_migrator, who keeps
-- CREATE. Since PG 15 PUBLIC has no CREATE there; also drop its USAGE.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO foa_app;

-- Everything foa_migrator creates from now on: rows for foa_app, nothing
-- more. Never re-granted on existing objects: migrations narrow some tables
-- (append-only audit and ledger tables, 0072's contact and safeguarding
-- tables) and a rerun must not undo that. A schema other than public needs
-- `GRANT USAGE ON SCHEMA ... TO foa_app` in the migration that creates it.
ALTER DEFAULT PRIVILEGES FOR ROLE foa_migrator
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO foa_app;
ALTER DEFAULT PRIVILEGES FOR ROLE foa_migrator
  GRANT USAGE, SELECT ON SEQUENCES TO foa_app;
ALTER DEFAULT PRIVILEGES FOR ROLE foa_migrator
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE foa_migrator
  GRANT EXECUTE ON FUNCTIONS TO foa_app;

-- 0072 grants the worker DELETE on these two tables when foa_worker exists
-- at migration time, which it does on a database bootstrapped first. If
-- the worker came later, give it only that grant, and only once 0072 has
-- taken DELETE from foa_app.
DO $$
DECLARE
  message_table oid := to_regclass('public.contact_message');
  safeguarding_table oid := to_regclass('public.safeguarding_report');
BEGIN
  IF has_table_privilege('foa_app', message_table, 'SELECT')
     AND NOT has_table_privilege('foa_app', message_table, 'DELETE') THEN
    GRANT DELETE ON public.contact_message TO foa_worker;
  END IF;
  IF has_table_privilege('foa_app', safeguarding_table, 'SELECT')
     AND NOT has_table_privilege('foa_app', safeguarding_table, 'DELETE') THEN
    GRANT DELETE ON public.safeguarding_report TO foa_worker;
  END IF;
END;
$$;
