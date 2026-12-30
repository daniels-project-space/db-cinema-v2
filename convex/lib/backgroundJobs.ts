const NON_LIVE_DEPLOYMENTS = ["honorable-pika-911", "veracious-wombat-196"];

function flagValue(value: string | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

function deploymentIdentity(env: NodeJS.ProcessEnv) {
  return [env.CONVEX_CLOUD_URL, env.CONVEX_SITE_URL, env.CONVEX_DEPLOYMENT]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .toLowerCase();
}

/** Crons run unless this is a known non-live deployment. The flag is only an override. */
export function backgroundJobsEnabled(env: NodeJS.ProcessEnv = process.env) {
  const flag = flagValue(env.DBC_BACKGROUND_JOBS_ENABLED);
  if (flag === "enabled" || flag === "true" || flag === "1") return true;
  if (flag === "disabled" || flag === "false" || flag === "0") return false;
  const identity = deploymentIdentity(env);
  return !NON_LIVE_DEPLOYMENTS.some((name) => identity.includes(name));
}
