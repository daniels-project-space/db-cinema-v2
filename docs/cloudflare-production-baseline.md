# Cloudflare production-based experiment

This isolated worktree starts at Vercel production commit `fe252432671c0ea3b6d36ab57150ffd668d4b0e8`. It is a separate alternative to the broader reconciled staging candidate. Nothing in this worktree has been deployed to production.

## Approach

- Use OpenNext for Cloudflare Workers with the Node.js compatibility runtime, R2 incremental cache and a Durable Object queue. Keep Convex as the application backend.
- Preserve the production application and port the Cloudflare ingress checks for the basket, checkout recovery, rate limiting, voice, admin attestation, Gmail OAuth and credit statements.
- Use an internal, short-lived, request-bound HMAC proof. The Worker removes incoming proof headers and refuses to issue a proof for Worker subrequests. Missing configuration fails closed.
- Fetch postcode shards through the Cloudflare assets binding. Keep the existing filesystem path for other hosts.
- Load the HEIC decoder from the browser using an absolute URL so the Worker bundler does not attempt to resolve a browser asset.
- Test Next.js 16.5.1 and OpenNext 1.21.0. The original 16.2.7 build compiled after the decoder fix, but its dependency audit reported critical Next.js advisories. Upgrade the Convex helpers and pin patched transitive packages in this experiment.

## Qualification

The local Cloudflare build, ingress regression and PDF adapter regression are exercised separately. The local Worker fixture uses loopback-only fake backend data and synthetic identities. It cannot prove live provider integration or production routing.

The patched Next.js 16.5.1 build passed in OpenNext. A local workerd test passed catalogue caching, postcode asset lookup, signed ingress, Gmail redirect, authorized and denied invoice access, and PDF rendering for the available statement types. The PDF adapter and ingress regression tests passed. A Wrangler dry run exported the Durable Object classes and reported a 3.9 MiB compressed bundle. The local preview printed a Durable Object warning, so deployed queue behavior still needs verification.

The local browser rendered the real homepage at 1280 and 390 pixels with synthetic backend data. It verified the route, product title, loaded Inter and Instrument Serif fonts, and the italic hero font role. Screenshots are in the adjacent `migration-evidence` folder. This is a local visual check. The separate password-protected staging site uses the reconciled candidate.

The final production-dependency audit reported 25 high and zero critical findings. The earlier production Next.js version reported critical advisories. This experiment updated Next.js, Convex helpers and two transitive packages. Review the remaining findings for actual reachability before release. No broad major-version upgrades were made to unrelated dependencies.

The generated Wrangler configuration has an unpublished Worker name and a staging cache bucket. Do not deploy it as a production configuration. Set and review the production bindings, secrets, domain and access policy during an approved cutover.

## Remaining release work

- Reconcile with the website owner's final source snapshot. The production-based branch does not contain unreleased changes in the active checkout.
- Review remaining dependency advisories and their actual reachability. The runtime dependency audit still reports high-severity findings in several packages.
- Requalify the complete application against a matching isolated Convex deployment and sandbox providers after source reconciliation.
- Complete and review the scoped staff-session migration, production insurance rules, provider callback delivery and all scheduled jobs.
- Keep production DNS and Vercel rollback available until an approved cutover has passed checks.
