/** This checks required settings; provider health is tracked by actual reconciliation. */
export function readDiditConfiguration() {
  const apiKey = process.env.DIDIT_API_KEY;
  const workflowId = process.env.DIDIT_WORKFLOW_ID;
  const webhookSecret = process.env.DIDIT_WEBHOOK_SECRET;
  const previousWebhookSecret = process.env.DIDIT_WEBHOOK_SECRET_PREVIOUS;
  const environment = process.env.DIDIT_ENVIRONMENT;
  const applicationId = process.env.DIDIT_APPLICATION_ID;
  if (!apiKey || !workflowId || !webhookSecret || !applicationId || !["sandbox", "live"].includes(environment ?? "")) return null;
  return { apiKey, workflowId, webhookSecret, previousWebhookSecret, environment, applicationId };
}

/** Guest-origin verification reuse is safe by default once booking ownership
 * and provider evidence pass the existing strict checks. Keep an explicit
 * opt-out for rollback if an environment needs to pause the feature. */
export function guestVerificationReuseEnabled() {
  return process.env.GUEST_VERIFICATION_REUSE_ENABLED?.trim().toLowerCase() !== "false";
}
