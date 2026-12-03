---
Status: accepted
---

# WorkOS verifies email and manages provider Sessions

Use the WorkOS User Management SDK for the email-only pilot's headless Magic
Auth. FOA retains its pages, Users, consent, access checks, staff second
factors and Step-up. FOA sign-in never creates a User. An address verified by
WorkOS still needs a matching FOA User or an allowed FOA sign-up.

- WorkOS delivers Magic Auth codes and WorkOS invitations itself. The app
  discards codes and invitation tokens returned by provider requests. FOA
  notices, confirmations, and guardian or consent codes keep their own
  authorization and delivery contracts. The application email port is
  unavailable in production while these workflows await a delivery decision.
- FOA reserves its IP and email allowances in Postgres, commits, then calls
  WorkOS. A provider outage can refund that request's allowance and gets one
  redacted report. Expected code and rate-limit refusals are ordinary
  results. WorkOS sees the email and, once linked, an opaque FOA User ID.
- Accept only verified, correctly scoped WorkOS access tokens and the
  provider's encrypted Session data. FOA independently enforces its Session
  lifetime, permissions, and second-factor state. The Worker can revoke
  provider Sessions using only an API key.
- Local and CI use an in-process fake wired to the capture mailbox. They
  ignore WorkOS credentials. In a deployment, an incomplete WorkOS
  configuration closes sign-in.

## Separate WorkOS environments

Use a staging environment and a different production environment. On each,
keep the default Client ID issuer, native email delivery and Magic Auth.
WorkOS can create its provider identity when processing a code. Enable
WorkOS sign-up for that flow while FOA sign-up stays invitation-only. Disable
passwords, social login, WorkOS MFA/passkeys and Radar for the pilot. Set
maximum session length to 30 days. FOA's staff policy can end its Session
earlier.

For each app, set **Applications → Redirects → User invitation URL** to
its canonical FOA origin plus `/sign-up/invitation` during the owner-run
staging setup. FOA accepts WorkOS's `invitation_token` on that same origin,
stores it in a private 15-minute cookie, and redirects to the clean
`/sign-up` URL. FOA verifies the pending invitation belongs to the supplied
address before sending a sign-up code. Before creating the User, FOA
rechecks the launch gate in the account transaction. WorkOS consumes the
invitation on authenticated sign-up.

The website requires all of `WORKOS_API_KEY`, `WORKOS_CLIENT_ID` and a
unique `WORKOS_COOKIE_PASSWORD` of at least 32 characters per environment.
The Worker needs only `WORKOS_API_KEY`. Keep secrets in the approved
environment store. Production activation is tracked separately in
[owner activation](https://github.com/SiddharthMuramkar/friends-of-animals/issues/418).

## Owner-run staging acceptance

Use controlled inboxes, invented data, and the staging credentials. Verify
that one WorkOS code arrives, is six digits, expires after ten minutes, and
only the latest works. Check the three wrong guesses and three sends per
minute per address. Confirm a native invitation arrives, remains scoped to
its address, and only an allowed FOA sign-up makes a User. Verify that a
new address on sign-in does not make a FOA User and any resulting provider
Session is ended. Exercise refresh and sign-out on an allowed account,
check FOA's second factor, then delete test Users and revoke their
Sessions. Record outcomes only, without inbox addresses, codes or tokens.

[WorkOS native emails](https://workos.com/docs/authkit/custom-emails) ·
[Magic Auth API](https://workos.com/docs/reference/authkit/magic-auth) ·
[WorkOS Session tokens](https://workos.com/docs/reference/authkit/session-tokens)
