---
Status: accepted
---

# Resend sends application email; WorkOS sends through it too

Online Donations need a thank-you email carrying the donor's first Receipt
link, and WorkOS has no API for an application's own email. So FOA adds one
general mail provider, Resend (through the Vercel Marketplace), as the
production adapter of the email port, and points WorkOS's custom email
provider at the same Resend account and verified domain
(`receipts@friendsofanimals.dev`). One provider, one domain, one sending
reputation, instead of WorkOS's best-effort shared domain.

This reverses the "WorkOS is the only live email provider" line in #327 and
#388 and amends ADR-0010's "the application email port is unavailable in
production". Production delivery opens message by message: the donation
messages first; every other workflow stays refused until #388 approves it.

## Considered Options

- **WorkOS only**: cannot send Receipts or any FOA notice.
- **Amazon SES** (removed in #386/#428): FOA does not operate AWS services.
- **Resend**: the Marketplace's messaging provider, and a WorkOS preset.
