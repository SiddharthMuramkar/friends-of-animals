# Protected production operations

The owner runs [Protected production operations](../.github/workflows/production-operations.yml)
from `main`. Production deployment and manual operations share the same
serialized queue. Each operation verifies that the journal and database contain
the same migration fingerprints in order before using the restricted app login.
Use this on the fresh database from the [cutover](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323).
A ledger mismatch refuses the operation.

## Owner setup

Follow [production access protection](https://github.com/SiddharthMuramkar/friends-of-animals/issues/396)
before provisioning credentials. Restrict both GitHub environments to `main`.
The `production-operations` environment requires the repository owner's review
and holds no secrets. The operation accesses the `production` environment only
after this approval. Restrict Actions, Deployments, and environment administration
writes to the owner. Agent credentials must have only the access needed for
ordinary repository work.

Store these secrets in the GitHub `production` environment:

| Secret                      | Purpose                                                                                                                                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PROD_DIRECT_URL`           | Direct Neon `foa_migrator` URL with `sslmode=verify-full`. The verification step reads the migration ledger.                                                           |
| `PROD_OPS_DATABASE_URL`     | Pooled Neon `foa_app` URL with `sslmode=verify-full`, on the same endpoint and database. The CLI checks the session and current role and refuses elevated connections. |
| `PROD_FIRST_ADMIN_EMAIL`    | Temporary email for the bootstrap step. Set it only for the bootstrap and remove it immediately after use.                                                             |
| `PROD_RECOVERY_ADMIN_EMAIL` | Temporary email for the current global super admin being recovered. Set it only for recovery and remove it immediately after use.                                      |

Keep the two database credentials scoped to their respective steps.
Enter the **direct** Neon endpoint and database as `host/database` in the
workflow's target field. Take it from the independently verified cutover
record. The pooled hostname differs by its `-pooler` suffix. GitHub masks
the secrets in the job, and the commands report outcomes without echoing
credentials, addresses or database URLs.

## Preflight and first admin

1. On the fresh target, run **preflight**. It verifies the exact migration
   ledger and checks the app database and principal in a read-only transaction.
2. Set the temporary email secret. Run **bootstrap-first-admin** with
   **dry run** enabled. The real account, role and audit writes are exercised
   and rolled back together.
3. Review the result and the confirmed target. Repeat with **dry run** set to
   false only when ready to create the first global super admin. This is a
   single transaction, including the command-line actor audit record. A
   pre-existing global super admin blocks the bootstrap.
4. Remove the temporary email secret. Sign in through WorkOS at the final
   HTTPS domain and enrol FOA's staff second factor. WorkOS verifies the
   email and links the existing FOA User on that sign-in. Manage later role
   grants in the application.

For a non-production rehearsal use a guarded local database in
`APP_ENV=local` and an invented address with `pnpm admin:bootstrap-super-admin`.
Rehearse the existing audit and second-factor steps on that isolated setup.

## Second-factor recovery

- For another Staff member, a freshly stepped-up super admin verifies the
  person's identity outside FOA, finds their account in **Admin → Roles**,
  and confirms the reset on that account.
- For break-glass recovery of a global super admin, the owner verifies the
  person's identity and agreed email address outside FOA. Set
  `PROD_RECOVERY_ADMIN_EMAIL` and run **reset-second-factor** with **dry
  run** enabled. Review the rollback result before approving an apply run.
  Remove the temporary secret after recovery.

Both paths clear factors and lockout, end local Sessions with their
verification passes and challenges, and commit the audit and WorkOS
revocation deliveries together. The recovered Staff member signs in
through WorkOS and enrols a replacement second factor. Rehearse both
paths with synthetic identities on a disposable database.
