# Marketplace request email confirmations

The `marketplace-request-emails` Supabase Edge Function sends only these transactional messages:

- **Request submitted:** to the requester/customer who sent a rent, sell, exchange, or donate request.
- **Request cancelled:** to the requester/customer whose request was cancelled, whether the requester or listing owner initiated the cancellation.

Acceptance, decline, listing-review, SMS, and push messages are not part of this feature. The dashboard remains the source of truth. Email content contains the listing/request details, rental dates and selected guarantee when present, the requester's message, and cancellation actor/time/reason when present. It does not include either participant's private phone number or contact email in the body.

## Delivery and security

The browser calls the Edge Function only after the request/cancellation RPC succeeds. The function validates the caller's Supabase access token, confirms that caller matches the request event, and claims a unique `(request_id, event_type)` delivery before contacting Resend. A small private database ledger prevents duplicate sends and permits up to five total attempts (the initial attempt plus retries) after provider failures. The only email recipient is read server-side from the requester's Supabase Auth account email. The service-role and provider keys stay in Edge Function secrets; none are exposed as `VITE_` variables.

The migration is `supabase/migrations/20261206133000_marketplace_request_email_delivery.sql`. Its pgTAP coverage is `supabase/tests/marketplace_request_emails.test.sql`. **The migration has not been applied to any database.** Apply it through the project's reviewed migration workflow before deploying the function. Do not apply it to production without explicit authorization.

## Provider setup

This implementation uses the Resend email API. Before deployment:

1. Verify a sender domain in Resend and choose a sender address on that domain.
2. Configure these Supabase Edge Function secrets in the intended environment:
   - `RESEND_API_KEY` — Resend API key.
   - `MARKETPLACE_EMAIL_FROM` — verified sender, for example `Vikka.lk <notifications@your-verified-domain.com>`.
3. Deploy the function: `supabase functions deploy marketplace-request-emails`.
4. Confirm that the deployed project has the database migration and the default Supabase Edge Function environment variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY` or `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`).
5. Test with accounts you control. Verify both submission and cancellation emails arrive only at the requester's account email, then test provider failure handling.

For local Edge Function testing, put the same variables in an untracked local env file and pass it to `supabase functions serve`. The local Supabase SMTP capture is for Supabase Auth emails; it does not capture messages sent directly to Resend. Do not use a live Resend key in automated tests. The shared Edge Function handler and frontend service tests mock delivery and send no real emails.

## Failure behavior

A request or cancellation remains saved if email delivery is unavailable or fails. The UI reports that the email could not be sent, keeps the dashboard available as the source of truth, and offers a retry for failed delivery (subject to the server-side attempt limit). A successful delivery is idempotent: invoking that same event again does not send another copy.
