const PRODUCTION_CLOUD_URL = "https://zany-wolf-18.convex.cloud";

function flagValue(value: string | undefined) {
  return value?.trim().toLowerCase() ?? "";
}

/** Background crons and their recovery loops run on production only, unless a deployment sets the flag. */
export function backgroundJobsEnabled(env: NodeJS.ProcessEnv = process.env) {
  const flag = flagValue(env.DBC_BACKGROUND_JOBS_ENABLED);
  if (flag === "enabled" || flag === "true" || flag === "1") return true;
  if (flag === "disabled" || flag === "false" || flag === "0") return false;
  const cloud = (env.CONVEX_CLOUD_URL ?? "").trim().replace(/\/$/, "");
  if (!cloud) return true;
  return cloud === PRODUCTION_CLOUD_URL;
}
