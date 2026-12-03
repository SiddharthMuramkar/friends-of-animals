# FOA transactional email

Resend is the candidate for confirmations, guardian or consent codes, and
notices. WorkOS sends account sign-in codes and WorkOS invitations. Local
development and CI read the Capture mailbox.

## Owner activation

1. Record the provider choice, budget, sending domain and approval in
   [the mail decision](https://github.com/SiddharthMuramkar/friends-of-animals/issues/388).
   Resend lists Free at 3,000 emails per month and 100 per day. Pro is
   US$20 per month for 50,000 emails without a daily cap. Check forecast
   peak days and review the
   [candidate processor inventory](privacy/data-inventory.md#candidate-transactional-email-processor).
   [Resend pricing](https://resend.com/pricing).
2. Verify ownership of the chosen FOA sender domain in Resend. Follow its
   [domain verification guide](https://resend.com/docs/dashboard/domains/introduction)
   for the domain's SPF and DKIM and confirm its DMARC policy. Use a
   sending-only key scoped to that domain, kept in the approved secret store.
3. Complete the synthetic test contract below. During
   [owner activation](https://github.com/SiddharthMuramkar/friends-of-animals/issues/418),
   install the shared Vercel Production values for the website and Worker.
   Set `RESEND_API_KEY` as sensitive and `RESEND_FROM` to the verified
   sender. Set `RESEND_PRODUCTION_ACCESS=true` only after approving the
   verified sender, budget and test evidence. Deploy through the
   approved production workflow. Until then, deployed general mail
   refuses to send.

## Test-mode contract

Use an isolated provider test setup and invented message content. After
approval, send to Resend's synthetic
[`delivered`, `bounced` and `complained` recipients](https://resend.com/changelog/sending-test-emails)
and its [synthetic suppression recipient](https://resend.com/changelog/email-suppression-visibility).
Confirm their outcomes in the provider dashboard. Check UTF-8 text and HTML.
On the delivered fixture, repeat one identical tracked request with the
same synthetic Delivery ID and verify that the provider returns the same
email ID. A different body with the same key must not produce a second
delivery. [Resend's idempotency contract](https://resend.com/docs/dashboard/emails/idempotency-keys).

Record pass or fail, timing and provider outcome without keys, addresses,
message bodies or codes. For a FOA tracked Delivery with an uncertain
outcome, reconcile by its opaque `outbox_delivery_id` tag and the provider's
email identifier before retrying. HTTP acceptance is separate from inbox
delivery. Resend's idempotency window is 24 hours.
