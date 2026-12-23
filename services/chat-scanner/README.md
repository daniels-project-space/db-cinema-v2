# Private chat scanner

The attachment feature stays gated by the application’s scanner release configuration. JPG, PNG, WebP, and UTF-8 text are supported, with a 10 MiB overall limit and a 1 MiB text limit. Text and PDF use download-only delivery with `nosniff` and a sandboxed content policy.

PDF capability is off by default. `CHAT_SCANNER_PASSIVE_PDF=enabled` requires the patched QPDF 12.4.3 image and a successful positive and negative parser self-test before the scanner advertises `static-pdf-v1` in its authenticated health response. A clean PDF verdict repeats that policy version. Images and text retain their existing verdicts. The PDF path uses QPDF structural JSON without extracting content streams, rendering pages, or invoking document actions. It accepts a limited classic cross-reference subset, up to 5 MiB and 40 pages. It rejects encrypted and incrementally updated documents, forms, actions, embedded files, uncommon stream formats, object streams, embedded fonts, and other structures beyond this policy. The original bytes also go through ClamAV. Documents that fail the policy may need to be exported as a simpler PDF or provided in another supported format.

QPDF runs under its own process limits with 128 MiB of address space, a 3-second CPU limit, a 3.5-second wall timeout, bounded parser output, and a private temporary directory. The scanner deletes its temporary copy on all paths and stops on a cleanup failure. The container builds the [Apache-2.0 QPDF release](https://github.com/qpdf/qpdf/releases/tag/v12.4.3) from a pinned verified source digest. The host regression `DBC_QPDF_TEST_BIN=/path/to/qpdf node scripts/test-chat-scanner-passive-pdf.cjs` exercises the real parser with a simulated ClamAV socket. A production rollout also needs the deployed scanner image and its real ClamAV transport qualified together.

The private authenticated `GET /health` endpoint checks that the engine has signatures less than 48 hours old and detects the harmless EICAR test string. It returns no customer data. The checker in `scripts/check-chat-scanner-health.cjs` uses the existing `CHAT_ATTACHMENT_SCANNER_URL` and `CHAT_ATTACHMENT_SCANNER_TOKEN` environment variables; it requires HTTPS, verifies a fresh nonce and fails closed on errors. It does not enable attachments.

Convex requires `CHAT_ATTACHMENT_SCANNER_URL=https://<private-ingress>/scan`, a random `CHAT_ATTACHMENT_SCANNER_TOKEN` of at least 32 characters, and the separate `CHAT_ATTACHMENTS_RELEASE_ENABLED=enabled` release switch. Leave the switch unset until the scanner image, ClamAV socket, automatic signature updater, private HTTPS ingress, health check, and alerting have all been verified. A missing, stale, malformed, or unreachable scanner keeps uploads unavailable; configuration alone never enables them. Run `node scripts/check-chat-scanner-health.cjs` against the configured private endpoint before considering the release switch.

The container listens on `0.0.0.0:8787` so a private HTTPS ingress can reach it; local direct runs remain loopback-only unless `CHAT_SCANNER_BIND_HOST` is set to a literal IP address. `EXPOSE` is image metadata and does not publish the port. Do not publish the raw scanner port to the public internet: allow only the private ingress, require TLS at that ingress, and configure the same long random bearer token in Convex and the scanner. The container health check calls the authenticated health endpoint, including its ClamAV signature and EICAR self-check.

The container still requires the deployment to mount a qualified ClamAV Unix socket at `/run/clamav/clamd.sock` and a fresh private tmpfs at `/run/scanner-tmp` owned by UID 1000. The service fails closed when either is missing or misconfigured. No clamd daemon, signature updater, HTTPS ingress, recurring external alert, or production service is provisioned by this repository.

This is a point-in-time diagnostic, not an automated alert or a substitute for signature refresh. Production needs a separately provisioned updater, protected transport, recurring monitoring and operational response before the gate can be considered for release.

## VPS deployment baseline

`deploy/compose.yaml` and `deploy/Caddyfile` are a local deployment baseline, not a live service. The actual request path is Convex HTTP/backend actions to the VPS; the Vercel page does not call the scanner directly. The Compose stack pins ClamAV 1.5.5 and Caddy 2.11.9 image digests, keeps scanner/ClamAV ports unpublished, uses a private Unix socket, persists the ClamAV database, and starts the official ClamAV image's FreshClam updater four times per day. ClamAV 1.5.5 includes Cisco-Talos fixes for vulnerabilities affecting versions through 1.5.4; check the official [release notes](https://github.com/Cisco-Talos/clamav/releases) before any future image update. The scanner stays on an internal network; only Caddy publishes 80/443. HTTPS terminates at Caddy and its access log is JSON. The scanner validates the bearer token and request nonce, while Caddy restricts HTTPS requests to the currently documented Convex egress ranges. Source IP is an additional filter only: Convex documents that those IPs are shared by deployments, so the long random bearer token remains mandatory. Keep the scanner DNS record DNS-only and update the proxy and host-firewall allowlists whenever Convex changes its [egress IP list](https://docs.convex.dev/production/networking).

The scanner token is mounted as a Compose secret from `CHAT_SCANNER_TOKEN_FILE`; it is never placed in the image or environment value. Set the same random value in the Convex server environment as `CHAT_ATTACHMENT_SCANNER_TOKEN`, and set the endpoint to `https://<scanner-hostname>/scan`. On the VPS, provision the secret file root-owned with mode `0440` and group 101 so the scanner's unprivileged UID 1000/group 101 can read it. Copy `deploy/.env.example` to an untracked `deploy/.env`, set the real hostname and secret-file path, then run `docker compose --env-file deploy/.env -f services/chat-scanner/deploy/compose.yaml up -d --build`. Do not add `CHAT_ATTACHMENTS_RELEASE_ENABLED` to this stack or turn it on in Convex.

The image health check verifies the authenticated nonce, current signature timestamp (maximum age 48 hours), and EICAR self-test; Caddy waits for that health check before starting. Scanner stdout emits sanitized JSON events (`health.ready`, `health.unavailable`, `scan.clean`, `scan.rejected`, `scan.unavailable`) with durations, byte counts, policy categories and engine/signature versions; it deliberately omits names, content, digests, tokens and nonces. Caddy logs request path/status and peer IP but not request headers or bodies. Run `node scripts/check-chat-scanner-health.cjs` from a monitored job on a recurring schedule and alert on non-zero exit; neither Compose nor this repository provisions that external alert destination. Keep the attachment gate off until the VPS stack, current-signature updater, host firewall, HTTPS certificate, secret synchronization, actual ClamAV/EICAR test, and recurring alert path have all been verified together.

The ingress allowlist in `deploy/Caddyfile` is region-agnostic and uses the Convex ranges documented on 13 December 2026. Convex egress ranges can change; confirm the selected deployment's region/ranges before production and enforce the corresponding inbound 443 allowlist in the VPS firewall. Keep port 80 reachable for automatic ACME HTTP validation and redirect only; never publish 8787 or ClamAV's socket/TCP port. ClamAV needs outbound access to refresh its official databases; restrict and monitor that egress at the VPS firewall. ClamAV's own authenticated readiness response remains the decisive freshness gate: a failed updater, stale database, missing socket, failed EICAR test, cleanup error, or overload makes scans unavailable, and the application hides new uploads.

On 16 December, the pinned Caddy 2.11.9 image validated the committed ingress configuration. An isolated HTTPS run with the actual scanner adapter, loopback allowlist, local certificate and simulated ClamAV verified the authenticated health probe, a digest-bound clean text scan, denial with stale signatures, rejection of unauthorized and off-route requests, and redacted access logs. The app gate, monitoring command and container probe now reject non-string scanner versions. The local run leaves live DNS, certificate renewal, Convex egress and recurring production monitoring to be verified on the deployed service.

Run `scripts/test-chat-scanner-container.cjs` with `DBC_SCANNER_TEST_CONTAINER` and `DBC_CLAMD_TEST_CONTAINER` set to dedicated offline test containers named `dbc-scanner-…test`. The test checks current signatures, harmless EICAR rejection, read-only filesystems, unprivileged processes and private temporary storage. It checks PDF rejection by default. Run it again with `CHAT_SCANNER_PASSIVE_PDF=enabled` on the test scanner to verify the authenticated capability, digest-bound passive PDF acceptance and rejection of active or trailing content. Both modes passed locally with the pinned ClamAV image and the built QPDF 12.4.3 image.
# Optional application-side outage monitor

`CHAT_ATTACHMENT_SCANNER_MONITOR_ENABLED=enabled` opts in to a five-minute
authenticated health check. It is off by default and does not enable uploads.
Two failed checks produce one owner alert; recovery produces one notice. A
leased check may be retried after a worker interruption, and late results are
discarded. Alerts contain no scanner credentials or customer information.

This monitor requires a running Convex deployment and working owner-alert
delivery. It cannot detect a Convex-wide outage; use an independent external
monitor as well before enabling production uploads. Validate scanner, alert
delivery and rollback first. Never enable the upload gate solely because this
monitor reports healthy.

PDF capability can be unavailable while image scanning remains healthy. If
PDF scanning is intended to be available, separately set
`CHAT_ATTACHMENT_SCANNER_MONITOR_PDF_ENABLED=enabled` to alert after two
healthy scanner checks without the PDF policy, with a separate recovery notice.
Leave that switch off when PDF scanning is intentionally disabled. Check the
PDF policy separately when qualifying PDF uploads. When changing this switch,
allow a monitoring check to run while it is off before re-enabling it, so a
previous pending failure streak is cleared.
