export function permanentPushProviderFailure(status: unknown): boolean {
  return typeof status === "number" && [400, 401, 403, 413].includes(status);
}
