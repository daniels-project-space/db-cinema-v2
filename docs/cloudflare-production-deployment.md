# Cloudflare production deployment

The production Worker is `db-cinema-rentals-production`. The application uses OpenNext and retains the existing Convex production deployment. The Worker has no workers.dev or preview URL. Its two routes are managed at the Cloudflare zone level.

Build with the production public values for `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL` and `NEXT_PUBLIC_SITE_LIVE`. The publishable Stripe key must be the production key. Keep server secrets in Cloudflare Worker secret bindings. Do not commit credentials.

Run `npm run build:cloudflare`, then `npx wrangler deploy --config wrangler.production.jsonc --minify` from this directory after review. Verify the deployed version, binding names, both hostnames, the `X-DBC-Hosting` header and the staff login. The R2 cache uses the `dbc-next-cache-prod-20261216` prefix in the existing project bucket. Review cache retention separately.

The cutover changed only the web DNS proxy status and added two Worker routes. Rollback restores the saved DNS proxy settings and removes those routes. The Vercel production project remains available for rollback. The exact DNS snapshot and route IDs are in the adjacent cutover evidence.
