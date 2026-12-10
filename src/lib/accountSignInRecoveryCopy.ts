export type AccountSignInDelivery = "queued" | "unavailable";

export function accountSignInRecoveryCopy(delivery: AccountSignInDelivery): string {
  if (delivery === "unavailable") {
    return "We couldn’t start sign-in email delivery just now. Nothing has been changed. Please try again later or contact the team.";
  }
  return "If an account uses this email, we’ll send a private sign-in link. Check your spam folder too. If it doesn’t arrive or has expired, contact the team before requesting another link.";
}
