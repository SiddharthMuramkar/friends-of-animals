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
  _Amended by [ADR-0011](0011-resend-for-application-email.md): production
  sends the donation messages through Resend, and WorkOS delivers its codes
  and invitations through the same Resend account and domain._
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
keep the default Client ID issuer, native email delivery (sent through
Resend, see ADR-0011) and Magic Auth.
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
address before sending a sign-up code. Listed sign-up requires a native
invitation and an active FOA allowlist entry. Open sign-up lets people verify
their email without an invitation after the owner records sign-off and
publishes the legal pages. Before creating the User, FOA rechecks the signup
policy inside the account transaction. WorkOS consumes supplied invitations
on authenticated sign-up.

The website requires all of `WORKOS_API_KEY`, `WORKOS_CLIENT_ID` and a
unique `WORKOS_COOKIE_PASSWORD` of at least 32 characters per environment.
In Production, an opaque `sk_` key also requires
`WORKOS_PRODUCTION_CREDENTIALS_SHA256`. The owner verifies that the key and
Client ID were issued by the same FOA Production environment, then stores
the lowercase hex SHA-256 of the trimmed Client ID, one LF, and the trimmed
API key, with no final LF. Store the digest separately in Vercel Production
with the other credentials. Recompute it from the verified pair when either
value changes. A configured digest must match; legacy `sk_live_` keys work
without a digest. Preview still requires an `sk_test_` key.

The Worker checks the same key and digest when applicable. It uses only
the API key to call WorkOS. Keep secrets in the approved environment store.
Production activation is tracked separately in
[owner activation](https://github.com/SiddharthMuramkar/friends-of-animals/issues/418).

## Nightly WorkOS identity retention

`retention.workosUnusedIdentityHours` defaults to 24. The nightly worker
pages through the directory and rechecks age, signs of use, external ID,
FOA links, address matches and invitation eligibility. It does this even
when `retention.enforce` is off. Only counts appear in the audit log.

WorkOS accepts deletion by user ID with no state precondition. By default
the worker can list and inspect but cannot delete unused users. An operator
may set `WORKOS_UNUSED_IDENTITY_CLEANUP=exclusive` only after counsel review
and staging verification that the dedicated environment's sole identity
writers are the current FOA website and worker. Remove unused registered
OAuth callbacks and verify that hosted signup cannot authenticate directly.
Disable external directory and SSO provisioning, imports, agents, and any
other app or operator path that can change users in that environment. Use
the same WorkOS environment and FOA `FIELD_HMAC_KEY` in the website and its
worker. The database rejects a mismatch in the FOA key proof. WorkOS does
not provide a comparable runtime proof of exclusive access, so leave the
setting unset if the provider-side controls cannot be verified.

The website commits a temporary blind-index reservation before a WorkOS
code operation. The worker reserves an unused address and rechecks the
exact provider ID before calling WorkOS. A timed-out deletion keeps the
address reserved until that provider ID is confirmed absent. A replacement
identity is always a different provider ID. Neither website nor worker
holds a database transaction open during the nightly provider calls.

Before changing WorkOS identity writer settings or rotating the FOA blind
index, drain scheduled and pending cleanup while the environment still has
exclusive writers. Keep uncertain claims blocked and resolve them through
WorkOS and the retry queue. Unset the cleanup option before making changes.
In a bounded maintenance window with sign-in paused and zero
pending claims, remove expired coordination rows and reset the shared key
proof before starting the website on the replacement key and verifying the
worker sees the same proof. Never reuse a staging proof or credentials in
production.

[WorkOS user deletion](https://workos.com/docs/reference/authkit/user)

## Owner-run staging acceptance

Use controlled inboxes, invented data, and the staging credentials. Verify
that one WorkOS code arrives, is six digits, expires after ten minutes, and
only the latest works. Check the three wrong guesses and three sends per
minute per address. Confirm a native invitation arrives, remains scoped to
its address, and only an allowed FOA sign-up makes a User. Verify that a
new address on sign-in does not make a FOA User and any resulting provider
Session is ended. Exercise refresh and sign-out on an allowed account,
check FOA's second factor, then delete test Users and revoke their
Sessions. Confirm a synthetic unused identity appears in the directory; for
an exclusive staging environment, verify it alone is removed and retrying
its opaque ID is safe. Verify that an in-flight signup and a linked account
survive the cleanup. Record outcomes only, without inbox addresses, codes
or tokens.

[WorkOS native emails](https://workos.com/docs/authkit/custom-emails) ·
[Magic Auth API](https://workos.com/docs/reference/authkit/magic-auth) ·
[WorkOS Session tokens](https://workos.com/docs/reference/authkit/session-tokens)

## Amendment on 2026-12-04 for Google sign-in (#509)

FOA also accepts Google OAuth through WorkOS for sign-in. WorkOS must
return a verified email that matches an existing, verified FOA User. FOA
applies its session caps and staff second-factor rules. WorkOS may create a
provider identity during OAuth. FOA account creation uses the email flow
governed by `auth.signupMode`.

`auth.googleSignIn` defaults to off. Leave it off until the owner and counsel
approve the separate policy-page copy. The owner handles activation.

1. Before enabling Google in either WorkOS environment, review
   `WORKOS_UNUSED_IDENTITY_CLEANUP=exclusive` using the drain and pause
   procedure above. Google can change WorkOS identities before FOA knows
   their email and can reserve it. Keep the option unset unless the owner
   re-verifies that the deployment meets the exclusive-writer conditions.
2. In each of staging and production, enable Google OAuth in WorkOS with
   FOA's own Google Cloud OAuth client for that environment. In Google
   Cloud, authorize the callback URI supplied by WorkOS. Production
   requires FOA's credentials. [WorkOS Google OAuth setup](https://workos.com/docs/integrations/google-oauth)
3. In WorkOS, register the app return URI
   `<APP_URL>/sign-in/google/callback` for that environment.
4. After copy approval, enable `auth.googleSignIn` in staging. Verify an
   existing account, the staff second-factor prompt, and refusal for an
   unknown Gmail address before enabling the switch in production.
