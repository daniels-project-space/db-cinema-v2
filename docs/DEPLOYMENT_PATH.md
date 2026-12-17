# DB Cinema deployment path

Use GitHub as the source of truth for the website and backend. Open a pull request to main, reconcile it with current main and check the exact merged commit before publishing.

## Website

Production traffic for both `dbcinemarentals.com` and `www.dbcinemarentals.com` goes to the `db-cinema-rentals-production` Cloudflare Worker. Build and verify the merged commit with the [Cloudflare production runbook](cloudflare-production-deployment.md). Vercel remains available as a rollback target. Its Git deployment status does not establish what the public domains are serving.

Use the protected build environment for production configuration. Confirm the new Worker version is serving both hostnames, check the `X-DBC-Hosting` response header and smoke-test storefront, checkout entry and staff access. Record the commit SHA and Worker version. Use the Worker deployment history to restore the prior version if the release fails.

## Convex

The protected GitHub workflow `deploy-convex-production.yml` publishes Convex runtime changes from main after successful CI and updates the `convex-production-deployed` tag. The manual dispatch also requires successful CI for the exact main commit. Verify the backend publish and tag separately from the website release. Keep customer bookings, provider messages and payments out of deployment smoke tests by using synthetic fixtures for those flows.
