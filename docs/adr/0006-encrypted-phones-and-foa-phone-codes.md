---
Status: accepted (updated by #333)
---

# Phones are encrypted contact fields; identity is email-only

A User's optional phone is personal data, not an identity credential. The
user table stores it only encrypted (AES-256-GCM, a fresh IV per value, the
column bound in) and retains its blind index, an HMAC of the E.164 number.
The keys are deps built once from `FIELD_ENCRYPTION_KEYS` (a versioned key
ring) and `FIELD_HMAC_KEY`. The Seam 1 harness supplies fresh keys and the
column value type admits only the cipher's output.

Every User has an email. Sign-up/sign-in, coordinator invitations and
guardian consent links are email-only. Account-backed invitation acceptance
matches the signed-in verified email. Public school consent links retain
their existing FOA-owned email proof-of-control code (no account required);
if the browser is signed in, that account's verified email must also match.
Legacy phone links cannot be opened, accepted or delivered. The general
SMS adapter and Setting remain for unrelated, deferred messages.

## Guardian confirmation

FOA owns guardian verification codes independently of sign-in: 6 digits,
10 minutes, five wrong guesses, and the existing Postgres request allowances.
The guardian confirmation code remains in the `verification` table with
its existing identifier format and HMAC secret. School consent-link codes
retain their own existing limits, hashes and scoped answer window. No new
phone code is written; legacy hashes and counters remain subject to retention.

## Consequences

- The append-only email NOT NULL migration fails rather than fabricating an
  email or silently deleting a phone-only account. See README for the
  synthetic local-data reset.
- Provider integration may replace sign-in without changing guardian
  verification hashes or the secret (or permitting a phone sign-in).
- A lost key loses every value stored under it (HR-05). Rotation adds a key
  version, re-encrypts, then drops the old one; a new HMAC key needs every
  blind index recomputed.
- Personal-data columns reuse `encryptedText()`, the cipher and, wherever
  they must be searched, a blind index with their own purpose.
