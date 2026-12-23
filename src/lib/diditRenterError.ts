import { ConvexError } from "convex/values";
import { DIDIT_RETRY_LIMIT_MESSAGE } from "../../shared/diditRenterRetryLimit";
import { DIDIT_RETRY_STATUS_PENDING } from "../../shared/diditRenterRetryPending";

const fallback = { message: "We couldn’t open verification. No new payment was taken. Try again, or contact the team below.", retryable: true };
export const DIDIT_RECOVERY_PENDING_MESSAGE = "Your verification is being checked. Please contact the team below if you need help.";

const retryBlocked = { message: "This verification needs the team’s help before you can try again. Contact us below.", retryable: false };
const signIn = { message: "Sign in to the account used for this rental, then try again.", retryable: false, next: "sign_in" as const };

const safeErrors: Array<[string, string, boolean]> = [
  ["This rental is closing without handover", "This rental is closing without pickup. You can still verify for future rentals.", false],
  ["closed two hours after its scheduled start", "This rental’s verification window has closed. If you think this is wrong, contact the team below.", false],
  ["Complete the rental payment and required card hold", "Finish payment and card setup before opening verification.", false],
  ["Complete the rental payment before opening verification", "Complete payment before opening verification. You won’t be charged again by retrying.", false],
  ["needs the team's review before another attempt", retryBlocked.message, false],
  ["no renter-actionable steps to resubmit", retryBlocked.message, false],
  ["did not confirm renter-actionable steps", retryBlocked.message, false],
  ["This booking is not ready for verification", "This rental isn’t ready for verification yet. Refresh your rental or contact the team below.", false],
  ["This verification protects linked rentals", "This verification is linked to another rental. Please contact the team below so we can help you continue.", false],
  ["Your verification is being checked by the team", DIDIT_RECOVERY_PENDING_MESSAGE, true],
  ["Your verification link is being checked", DIDIT_RECOVERY_PENDING_MESSAGE, true],
  ["Another verification may be in progress", DIDIT_RECOVERY_PENDING_MESSAGE, true],
  ["The existing verification link is unavailable", "Your existing verification link is unavailable. Message the team in this rental’s chat so we can help you continue.", false],
  ["Automatic verification is temporarily unavailable", "Verification is temporarily unavailable. Contact the team below before continuing.", true],
];

export function diditRenterOpenFailure(error: unknown): { message: string; retryable: boolean; next?: "sign_in" | "check_status" } {
  if (error instanceof ConvexError && error.data && typeof error.data === "object" && "code" in error.data) {
    if (error.data.code === "DIDIT_RETRY_TEAM_REVIEW") return retryBlocked;
    if (error.data.code === "DIDIT_RETRY_LIMIT") return {
      message: DIDIT_RETRY_LIMIT_MESSAGE,
      retryable: false,
    };
    if (error.data.code === "DIDIT_RETRY_SIGN_IN") return signIn;
    if (error.data.code === "DIDIT_RETRY_RESULT_PENDING") return {
      message: DIDIT_RETRY_STATUS_PENDING,
      retryable: false,
      next: "check_status",
    };
    if (error.data.code === "DIDIT_RENTER_STATUS_PENDING") return {
      message: "We’re checking an updated Didit result. Check verification status before continuing.",
      retryable: false,
      next: "check_status",
    };
    if (error.data.code === "DIDIT_RENTER_CASE_UNAVAILABLE") return {
      message: "We couldn’t find your existing verification with Didit. Message the team in this rental’s chat so we can help you continue.",
      retryable: false,
    };
  }
  const message = error instanceof Error ? error.message : "";
  const normalized = message.replace(/^Uncaught Error:\s*/, "");
  if (normalized.includes("Didit returned an unreadable verification result.")) return {
    message: "We couldn’t read Didit’s latest result. Check verification status before continuing.",
    retryable: false,
    next: "check_status",
  };
  if (["Please sign in to verify this booking", "Sign in to retry this rental's verification",
    "Verification changed. Sign in and refresh this rental"].some(fragment => normalized.includes(fragment))) return signIn;
  const match = safeErrors.find(([fragment]) => normalized.includes(fragment));
  return match ? { message: match[1], retryable: match[2] } : fallback;
}
