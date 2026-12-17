# DB Cinema business Gmail connection

The site has a gated OAuth connection for outbound mail and Gaffer's incoming-email workflow. OAuth tokens stay encrypted in Convex. Server actions refresh them and call Gmail, and the browser receives only a short-lived Google authorization URL. The expected Google sign-in account is `dbcinemarentals@gmail.com`, with `info@dbcinemarentals.com` configured as the verified public send-as alias. A dedicated `info@` mailbox is also accepted if that is the account that owns the alias.

## Google Cloud setup

1. Select or create the Google Cloud project that will own DB Cinema's OAuth app. [Open the Gmail API page](https://console.cloud.google.com/apis/library/gmail.googleapis.com) and enable it. Follow Google's [OAuth consent screen setup](https://developers.google.com/workspace/guides/configure-oauth-consent) to configure the Google Auth Platform.
2. Create an OAuth client with application type **Web application** using Google's [web application credentials guide](https://developers.google.com/workspace/guides/create-credentials). Add `https://dbcinemarentals.com` as an authorized JavaScript origin and `https://dbcinemarentals.com/api/admin/gmail/callback` as an authorized redirect URI. The redirect URI must match exactly.
3. Add the business account as a test user while the app is in testing. The site requests `openid`, `email`, `https://www.googleapis.com/auth/gmail.modify`, and `https://www.googleapis.com/auth/gmail.settings.basic`. The settings scope lets the callback and sender confirm that `info@dbcinemarentals.com` is a verified send-as alias. The app does not request the full-mailbox `mail.google.com` scope.
4. Add these server environment variables in Vercel and Convex. Use the same values in both systems for the client ID, client secret, and encryption key:

   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`
   - `GMAIL_TOKEN_ENCRYPTION_KEY` — generate a 32-byte key, encoded as base64 (for example, `openssl rand -base64 32`)
   - `GOOGLE_OAUTH_REDIRECT_URI=https://dbcinemarentals.com/api/admin/gmail/callback` (Vercel)
   - `INBOUND_EMAIL_SECRET` (the same existing secret in Vercel and Convex)
   - `INBOUND_REPLY_ADDRESS` (Vercel and Convex; the configured Gaffer reply route)
   - `APP_URL=https://dbcinemarentals.com` (Convex, used by the Gmail sync worker)
   - `OWNER_EMAIL=info@dbcinemarentals.com` (Convex, if this variable is already set)

   Keep the OAuth client secret, encryption key, and inbound secret in server-only environments. Do not use `NEXT_PUBLIC_` names for them or paste their values into chat.

Gmail delivery also needs `GMAIL_DELIVERY_FINGERPRINT_KEY` (a stable base64-encoded 32-byte key). Reconcile unresolved send attempts before rotating it. The cutover flags are `GMAIL_INBOUND_ENABLED` in both Vercel and Convex, plus `GMAIL_OUTBOUND_ENABLED`, `GMAIL_TRANSACTIONAL_ENABLED`, and `GMAIL_CHAT_REPLY_ENABLED` in Convex. Sent import and expired-checkpoint recovery also have separate Convex flags, `GMAIL_SENT_RECONCILIATION_ENABLED` and `GMAIL_HISTORY_RECOVERY_ENABLED`. Leave these flags off until the corresponding migration gates below are complete. The OAuth start/callback routes also need the existing `NEXT_PUBLIC_CONVEX_URL` setting in Vercel.

## Connect the mailbox

Before connecting, add and verify `info@dbcinemarentals.com` under Gmail **Settings → Accounts and Import → Send mail as**. Also make sure `bookings@dbcinemarentals.com` and `gaffer+…@dbcinemarentals.com` are routed into the connected Gmail inbox. Use the existing Google Workspace alias or your domain mail-forwarding service; OAuth cannot read mail that is still delivered only to Resend or another mailbox. Test one customer reply through that route before disabling the old inbound webhook.

After the code and environment are deployed, open the admin **Messages → Emails** view, choose **Connect Gmail**, sign in as `dbcinemarentals@gmail.com`, and grant the requested access. The callback verifies the Google identity and the `info@` send-as alias before it stores the encrypted refresh token. A Convex schedule checks Gmail history once a minute; each new message goes through the existing Gaffer dedupe, reply, and human-handoff path. The current code can still use Resend for eligible messages when Gmail is disabled or fails before dispatch; Gmail is not the exclusive sender until the migration gates below are completed. When Gaffer asks for a human, the existing escalation sends the customer message to the owner inbox and copies the owner on the reply.

The initial history checkpoint is captured at consent. During normal live sync, Gaffer only considers eligible new incoming messages for automatic replies. A historical recovery scan can import older eligible mail with automatic replies suppressed.

## Google verification

`gmail.modify` is a restricted Google OAuth scope. Before a public production OAuth app can use it broadly, Google may require app verification. Because this website stores message content in its backend and uses that content to produce replies, Google can also require a third-party security assessment for production verification. See Google's [Gmail scope classifications](https://developers.google.com/workspace/gmail/api/auth/scopes) and [restricted-scope verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification). Testing-mode consent is not a substitute for production approval.

The local migration inventory in [GMAIL_TRANSPORT_MIGRATION_PATHS.md](GMAIL_TRANSPORT_MIGRATION_PATHS.md) is the source of truth for cutover gates. Do not disable the Resend inbound webhook or remove its outbound fallback until every sender path and retry/uncertain-delivery case is qualified against a test mailbox and pending provider attempts are reconciled. The current fallback remains intentional during that migration.
