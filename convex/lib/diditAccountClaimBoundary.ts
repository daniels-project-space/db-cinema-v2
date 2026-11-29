export function conflictingDiditAccountClaim(account: any, flow: "booking" | "shadow" | "later_handover"): boolean {
  if (!account) return false;
  return flow !== "booking" && !!account.activeDiditVerification ||
    flow !== "shadow" && !!account.activeDiditShadow ||
    flow !== "later_handover" && !!account.activeDiditLaterHandover;
}
