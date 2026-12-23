# Gaffer email hours evidence rollout

`GAFFER_HOURS_EVIDENCE_REQUIRED` is off unless explicitly set to `enabled`. Leave it off during ordinary local development and until the website, Convex functions and schema are deployed together and checked. With it off, legacy callers retain their existing behavior; replies that carry evidence still receive the new claim and dispatch checks.

New Gaffer-generated replies carry either the validated hours-and-holiday guidance used for generation or the versioned `no-hours-used-v1` marker for a deterministic answer that did not use hours. The latter must only be attached by a path that actually avoided hours facts. Account-chat replies use their existing transactional context fence.

Before enabling enforcement, inventory automatic email and voice follow-up producers, verify they supply a witness, and review in-flight legacy outbound rows that have no witness. Test the deployment in a non-production environment, including changed settings before claim and before dispatch, safe preflight regeneration, and ambiguous provider responses. Missing evidence is held for review when enforcement is enabled; never auto-resend an uncertain email. Confirm unrelated deterministic replies with the no-hours marker still send once.

Enable only after those checks and operational review. Monitor held legacy rows and reconcile them individually; do not infer that a missing witness means no hours were used. A settings change after the final dispatch claim or after an email reaches its provider cannot be recalled. The website response recheck is best-effort, not an atomic publication fence. Updating the local static voice knowledge file does not update the external provider until separately synced and verified.
