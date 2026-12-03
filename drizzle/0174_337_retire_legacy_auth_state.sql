-- The WorkOS runtime keeps FOA users, sessions, factors, guardian codes and
-- audit. Retire only the obsolete Better Auth credentials table. Its expected
-- state is empty, and no legacy session should be live on the cutover target.
DO $retire_legacy_auth$
DECLARE
  previous_row_security text := current_setting('row_security');
BEGIN
  LOCK TABLE "public"."session" IN SHARE MODE;
  LOCK TABLE "public"."account" IN ACCESS EXCLUSIVE MODE;
  SET LOCAL row_security = off;

  IF EXISTS (SELECT 1 FROM "public"."account") THEN
    RAISE EXCEPTION 'Legacy auth retirement requires an empty account table.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "public"."session"
    WHERE "workos_session_id" IS NULL AND "expires_at" > CURRENT_TIMESTAMP
  ) THEN
    RAISE EXCEPTION 'Legacy auth retirement found unexpired sessions without a WorkOS link.';
  END IF;

  PERFORM set_config('row_security', previous_row_security, true);
  DROP TABLE "public"."account" RESTRICT;
END;
$retire_legacy_auth$;
