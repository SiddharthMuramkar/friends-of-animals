# How FOA's database works (plain words)

From spec [#315](https://github.com/SiddharthMuramkar/friends-of-animals/issues/315). The technical version is the README's [Database and migrations](../README.md#database-and-migrations).

Think of the database as a filing cabinet and the website as the front desk. [Neon](https://neon.com) looks after the cabinet. It keeps the contents even when its query engine sleeps; a real visit wakes the engine. In the Neon dashboard, **Branches → Compute** shows activity and whether it goes idle. If it stays awake overnight, a job or monitor is still visiting.

## Three keys

Three different keys (database logins) open different parts of the cabinet:

- **The website's key** (`foa_app`) can read and record normal business changes.
- **The Worker's key** (`foa_worker`) can carry out follow-up work, including explicitly permitted deletion.
- **The migrator's key** (`foa_migrator`) alone changes the cabinet's structure. Only the production deployment on GitHub uses it, for its migration steps; the website and the Worker never have it.

Pooled connection addresses share connections efficiently; the website and the Worker use them. The direct migration address is one private connection, so the structure-change lock holds. Don't paste addresses in issues, chats or files. The app and the Worker share the field-encryption keys; keep independently recoverable copies in the password manager, even though the hosting company secures the disk.

## Follow-up work

A donation records payment, receipt and pending follow-ups together. An Outbox Delivery is a note saying what to do next, not another payment. A Vercel queue message rings the bell; the Worker drains due notes, retries failures and finishes. Reminders ring at their due time. The nightly repair catches missed signals. The database can sleep between real work. Check retry and alert behaviour on test data, never by corrupting live records.

## Where the databases are

GitHub CI uses a disposable Postgres and invented data; laptop development uses local Postgres and fake services. A manual production deployment builds the site, applies migrations, verifies their count, uploads the prebuilt code, checks the candidate, then assigns the live domain ([Production deploys](../README.md#production-deploys)). A new production database contains the required structure and defaults, not sample accounts. Nothing in a normal code merge deploys it.

## Recovery

Neon keeps a short recovery history (seven days). Practise restoring a known test record on an isolated branch, then remove that practice branch; don't rewind live production for practice ([Recovery on Neon](../README.md#recovery-on-neon)). The database only stores references to files, so recovering it does not restore R2 media. File copying is deferred with media ([docs/media-activation.md](media-activation.md)).

## Errors and logs

Sentry reports errors; the long-lived log archive is separate ([Sentry setup](vps-exit/sentry-monitoring.md), [log archive](../infra/log-archive/README.md)). Check both, and check the owner's email alerts.
