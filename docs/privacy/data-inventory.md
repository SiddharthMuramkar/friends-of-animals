# Data inventory

FOA keeps a list of every database column that holds personal data, with
what it is kept for and for how long. Staff admins and super admins can
read the catalogue at `/admin/privacy` after passing their second factor.

WorkOS handles sign-in codes. FOA still stores guardian-code hashes and
retains historical verification rows until lawful expiry. Migration 0174
removes only the empty legacy provider-credential table. Local Sessions,
staff factors and audit keep their existing retention rules.

## WorkOS identity processor

WorkOS AuthKit processes email, an opaque FOA identifier and provider Sessions
in the US for identity verification. Its Session data can include network and
browser metadata. FOA does not send its role grants, staff factors or private
application records with that identity link. Counsel must confirm the legal
basis, transfers and disclosure before real-data activation.
[WorkOS data handling](https://workos.com/blog/workos-security-review).

A verified rights export includes the subject's own FOA link. An approved
erasure ends local Sessions and queues deletion by opaque provider ID, even
when a legal financial record requires FOA to retain the account row. A hold
blocks deletion. The retained row cannot be used to sign in again. FOA's
closure record does not certify that the provider has completed deletion;
Worker retries and the failure alert track that separately.

The nightly WorkOS scan runs independently of the general retention switch.
The audited period is 24 hours by default. It keeps identities with a WorkOS
external ID, matching or linked FOA account, active FOA invitation, or recent
authentication. The scan retains a private cursor and short-lived blind indexes
for coordination. An interrupted deletion keeps its claim until the result can
be confirmed. Nightly audit entries contain counts only. The staff data
inventory shows WorkOS processing and the active retention period.

## Resend email processor

In production Resend (ADR-0011) receives each donation message FOA sends:
the donor's email address, the subject and the rendered body, which holds
the donor's name, the amount, the Receipt number and, for a thank-you or a
receipt link, a 7-day Receipt link. No other FOA workflow sends through it.
Once the owner points WorkOS's custom email provider at the same Resend
account (#505 wizard, stage 6), WorkOS's sign-in codes and invitations go
through it too: the recipient's address, the code or invitation link, and
FOA's WorkOS environment name. Resend keeps its own sending logs; the
sending region is the owner's choice at install (#505). FOA stores no
Resend message ID.
Counsel must confirm the legal basis, transfers and disclosure before
real-data activation (pending; no wording here is approved).

The list lives in
[`inventory.ts`](../../src/server/modules/privacy/inventory.ts), which
includes the [contact inbox entries](../../src/server/modules/contact/inventory.ts).
The [coverage test](../../src/server/modules/privacy/inventory.test.ts)
checks the full schema. Each column needs either a catalogue entry or an
explicit entry in [`non-personal.ts`](../../src/server/modules/privacy/non-personal.ts).
The test also checks that each column built with `encryptedText()` is
listed and named with the `_ciphertext` suffix.

## Adding a column

A ticket that adds a column holding personal data adds one entry to
the catalogue and a purpose message keyed by table and column in
[`adminPrivacy.json`](../../messages/en-IN/adminPrivacy.json) in the same pull request.
The catalogue and staff page both read the purpose from that message.

- `table` and `column` give the names as Postgres has them.
- `category` and `purpose` describe what the field holds and what FOA uses it for.
- `subject.kind` and `subject.via` describe whose data it is and how the field links to them.
  Add a staff-facing label in `subjectKinds` for a new kind. In a compound path,
  `entity_type` selects the record that `entity_id` identifies, and the invitation `kind`
  distinguishes an invited teen from a requested guardian found by `contact_hash`.
  A guardian contact recorded during school enrolment is identified by the
  contact fields on the participant's profile.
- `retention.policy`, `retention.period` and `retention.basis` identify the policy key,
  the default period and why FOA keeps the field that long.
- `retention.toConfirm` is `true` while the period awaits counsel confirmation (HR-31).
- `onExpiry` describes the intended treatment at expiry.

Staff-written reasons for institution decisions and payment reviews, as well as refund
decision notes, belong in the catalogue. An assigned participant age group and
the safeguarding reporter's child indicator are demographic data.

Ledger descriptions and line memos may name counterparties. Finance authorship
stays with the append-only journal. Ledger category names and public labels may
also name people. The transparency read model (#110) selects only the
categories' designated public labels (or a safe group/system label), never
private names, journal descriptions, memos or finance authors. For each
published financial year it selects opted-in individual wall names and
disclosed organisation names and totals only. Individual amounts, contact
details, PAN, receipt details, identifiers and budgets never leave the
private read models.

Encrypt a column with `encryptedText()` when it identifies a person directly,
such as a phone number, personal email address or date of birth. An institution's
own office contact details are stored plain and listed in the catalogue.

The sign-up allowlist (#343) holds an encrypted email and a purpose-scoped
blind index. An entry permits sign-up for 30 days or until a super admin
revokes it. The retention sweep removes expired or revoked entries when
enforcement is enabled, respecting legal holds linked to verified accounts.
Verified account holders' rights exports include their own records without
blind indexes; erasure removes them unless held. Allowlist administration
audits only opaque row IDs and expiry details.

A directory listing (#127) can be an individual rescuer's or foster caregiver's own,
so its name, slug, description, place and contacts are personal data. Its address,
phone and email are encrypted; city, state and pin code stay plain because the
public page shows them. The policy `directoryListings` keeps it while it is in the
directory (no daily job yet, HR-31). Its documents are files of purpose
`directory_document`, which only staff open.
An approved erasure detaches and anonymises the owned listing (including its
identifying public address) and deletes the subject's uploaded directory documents.
The listing id, verification timestamp and non-identifying service data can stay
with adoption records and existing representatives. An eligible representative of
an organisation may take ownership, but publication waits for new details and
staff verification. A legal hold preserves the data but withdraws the held listing from publication.
Directory and adoption public read models are read fresh, since the erasure worker
cannot invalidate Next.js caches.

An adoption listing (#129) is about an animal, so its details are not personal data,
but its state, city and pin code say where an individual foster caregiver lives; those
and the representative who wrote it are listed under `directoryListings`, because an
adoption listing lives and goes with its directory listing. Its photos are files of
purpose `adoption_photo`; only their resized copies are ever public.

Announcement inbox titles and bodies are encrypted. Their retention period is
365 days after the recipient reads the message (HR-31, pending confirmation).

## Physical artwork custody

Condition photos (#94) are linked to one artwork from upload onwards, and held
as private Files for authorised verification staff. The custody record includes
inspection notes, discrepancy and resolution, material, storage location, return
requester, hand-over recipient or courier tracking and staff actor identifiers.
It follows the entry record's retention period (HR-31, pending confirmation);
erasure of the artwork's entry removes linked records and private photo objects.
A custody event is append-only while its artwork exists. Return windows carry
no claimant identity and begin at the first actual results publication.

## Auction lots

An auction lot links the creator's artwork and the consent event that made it
eligible. It records the lot code, staff-created story and any cancellation
reason. These are creator data retained with the Entry record (HR-31, pending
confirmation); the artwork's erasure cascades to its lots. The manager's
account is recorded separately. Public reads calculate credit using current
consent and never expose a private image, storage key, reserve price or an
identifiable minor beyond first name and last initial. Lot details are not
indexed.

## Breach log

A breach's title, impact, authority reference and timeline notes are
encrypted, because they can name the people affected. The catalogue also
lists who leads the response, who wrote each timeline entry, who was told,
and the accounts and child profiles a notice couldn't reach. All of it is
kept while the breach is open and for 5 years after it closes, then deleted
with the breach (HR-31, pending confirmation).

## Rights requests

A privacy rights request names whose data it is about by id (an account or a
child's profile) and who filed it. What the requester asks to correct, why a
request was refused, what was corrected and the grievance officer's notes are
encrypted. A closed request and its notes are deleted 3 years after it closes
(`privacyRequests`, HR-31, pending confirmation). An erasure leaves an
`erasure_record` holding ids only: whose data it erased, what it did with each
kind of record and what it kept, as proof of the erasure and so it can be done
again after a backup is restored (HR-30).

## Volunteer applications

A volunteer application holds the applicant's date of birth (encrypted,
copied from their participant profile when they have one), the areas they
offered and when they are free, the guardian who approved a 14- to
17-year-old's application, the consent events behind the two declarations,
and the community manager who decided, with a decline reason (encrypted).
An application declined or withdrawn is deleted 365 days after it closes
(`volunteerApplications`); an approved one stays while the person volunteers
(HR-31, HR-55, pending confirmation).

## Scheduled retention

The worker runs the retention sweep
([`sweep.ts`](../../src/server/modules/privacy/sweep.ts)) at 02:15 IST over
the policy registry in
[`policies/`](../../src/server/modules/privacy/policies/index.ts). Every
entry's `retention.policy` names either a swept policy or a lifecycle policy
that the data follows instead. The sweep starts in dry-run mode and records
counts per policy in the audit log, never personal data. A super admin can
change the timed periods and turn on enforcement (`retention.enforce`) in
`/admin/settings` after counsel confirms them. Statutory floors and legal
holds still apply.

A super admin places a legal hold on an account, a participant profile or an
institution from `/admin/privacy`, with a fresh second factor. While a hold
is in force the sweep keeps every record about that subject and counts it as
held. Closed contact messages default to 24 calendar months, and quarantined
uploads and their objects default to 30 days after quarantine. A payment's
proof is never purged: `offline_payment.proof_file_asset_id` stays required,
so a quarantined proof is kept with its payment record. Payment records are
anonymised, not deleted, after the 8-year financial floor.

## Competition entry data

The proposed entry retention periods are three years after the competition
ends for entry text, participant references and upload history, and 90 days
after it ends for the private originals and their metadata-stripped copies.
This gives FOA time to process and review the work, handle appeals, and answer
later questions about the entry. Counsel confirms these defaults under HR-31.

Notices reference an upload attempt by its ID. The submitted attempt stores
the adult participant's original title so receipt retries still describe
the work that was submitted. Failure notices use the Entry ID and upload
reference.

Pending replacement text is cleared when the image passes, fails or is
superseded. Upload grants and unused staged objects are cleared by the worker
after the 10-minute upload URL expires. A separate worker delivery checks the
same staging key again an hour after expiry to clear bytes from in-flight PUTs.

### Staff-assisted guardian withdrawals

Staff look up an existing school enrolment to verify and record the request.
The existing consent event records the enrolment’s consent scope, version and
staff-recorded method. Its audit entry records the enrolment ID and how
authority was verified. These records follow consent-event and audit-log
retention. The withdrawal page collects no contact or child details.

### Guardian withdrawals without an account (#408)

A school-route guardian enters an email address after the human check and
gets a one-time code. `guardian_withdrawal_code` holds one row per address,
keyed by a blind index of the address (never the address): two keyed
hashes of it, the code's keyed digest, its wrong tries, and after a right
code the digest of a 15-minute session token. A code lasts 10 minutes and
five tries; a new code replaces the row's code, tries and session. An
expired row stops working at once, but no job sweeps the table: the next
code request, from anyone, deletes every expired row. Requests count against
`form_rate_limit` (five per address and ten per network an hour, keyed
hashes only).

`participant_profile.guardian_email_hash` is a blind index of the guardian
email a school recorded, so the verified address finds its children. It is
cleared with the email (erasure) and follows the profile's retention. A
profile saved before migration `0180` gets its index from
`pnpm registration:backfill-guardian-email-hashes`, which decrypts the
recorded email in the app and stores only the index; until it runs, staff-
assisted withdrawal still works for that child.

The verified guardian sees only each matching child's first name and
school. A withdrawal appends a consent event with method `email_code`, the
address's consent-link contact hash as the giver, no account, and the
enrolment's declaration version (or the display consent version it
withdraws). Its audit entry holds the competition, document and version,
without IP or user agent. Both follow consent-event and audit-log retention.

## Blind judging

The judge's score sheet identifies the assigned judge and contains private
comments about a participant's entry, plus numerical criterion scores. The
`judgingRecords` lifecycle proposes 90 days after round results, pending
counsel (HR-31). Removing an assignment deletes its score sheet and scores;
completion and later changes are audited, but free-text comments are not
copied to the append-only audit log.

The scoring view never returns personal metadata or the original upload.
The locked ranking and outcome snapshot is linked to the entry; it follows
the judging-record lifecycle and is erased with its owning pool row. Lock
override reasons must not contain participant details. Private judging
assessments, including unpublished rankings, are excluded from automated rights exports until
FOA can review the confidential material without exposing another person or
unfinished results. A privacy officer handles those requests. The derivative
worker strips file metadata; any name the participant includes within the
visible work is not automatically redacted.

## Server logs (outside the database)

The privacy policy says the servers keep short technical logs (such as the
time of a request and an IP address) for 365 days. They are not database
columns, so the catalogue above does not list them. The planned independent
Log archive (#453) encrypts sanitized Vercel batches and requires private
storage with 365-day expiry and verified legal holds. Mumbai/India is the
planned location pending provider and legal approval.

- **Kept per request:** times, deployment, request and trace ids, status,
  level, region, host, method, the route template of the path, and a recognized
  operational summary. Client IP retention requires counsel approval (#299).
- **Never kept:** query strings, referrers, user agents, TLS fingerprints,
  dynamic identifiers or unknown request paths (replaced by route templates
  such as `/receipts/[token]` or an unknown-route marker), and any raw
  messages, bodies, credentials or unnecessary personal details.
- **Who can read:** the authorized reader, using separate read access and the
  archive key. Rights
  requests do not search these logs; whether they must is for counsel
  (#299).
- **Details:** [`infra/log-archive/README.md`](../../infra/log-archive/README.md).
