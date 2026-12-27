/** Single abandoned-basket nudge decision. Pure and idempotent: at most one nudge per basket. */
/** Matches the existing consented basket follow-up: one reminder, due 24 hours after the last basket update. */
export const ABANDONED_BASKET_NUDGE_DELAY_MS = 24 * 60 * 60 * 1000;

export type NudgeCandidate = {
  nudgeSentAt?: number;
  updatedAt: number;
  expiresAt?: number;
  state?: string;
  emailFollowupConsentAt?: number;
  followupsDisabled?: boolean;
  deliveredAt?: number;
  followupStage?: string;
  email?: string | null;
  lineCount: number;
  completed?: boolean;
};

export type NudgeDecision = { send: false; reason: "already_sent" | "opted_out" | "no_email" | "empty" | "completed" | "stopped" | "expired" | "too_recent" } | { send: true };

export function abandonedBasketNudgeDecision(basket: NudgeCandidate, now: number): NudgeDecision {
  if (basket.nudgeSentAt || basket.deliveredAt || basket.followupStage === "week_one" || basket.followupStage === "complete") return { send: false, reason: "already_sent" };
  if (basket.completed) return { send: false, reason: "completed" };
  if (basket.state === "stopped" || basket.followupsDisabled) return { send: false, reason: "stopped" };
  if (!basket.emailFollowupConsentAt) return { send: false, reason: "opted_out" };
  if (!basket.email || !basket.email.includes("@")) return { send: false, reason: "no_email" };
  if (basket.lineCount < 1) return { send: false, reason: "empty" };
  if (basket.expiresAt !== undefined && basket.expiresAt <= now) return { send: false, reason: "expired" };
  if (now - basket.updatedAt < ABANDONED_BASKET_NUDGE_DELAY_MS) return { send: false, reason: "too_recent" };
  return { send: true };
}

export function abandonedBasketRestoreLink(siteUrl: string, recoveryId: string) {
  return siteUrl.replace(/\/$/, "") + "/plan?recovery=" + encodeURIComponent(recoveryId);
}

export function abandonedBasketNudgeEmail(restoreUrl: string) {
  const safe = restoreUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return {
    subject: "Your DB Cinema Rentals basket is saved",
    html: "<p>You left equipment in your basket.</p><p><a href=\"" + safe + "\">Return to your basket</a> to pick up where you stopped.</p><p>This is the only reminder we will send about this basket. You can turn basket reminders off from the basket page.</p>",
  };
}
