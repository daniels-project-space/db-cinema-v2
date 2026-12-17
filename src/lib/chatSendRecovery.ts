import { withActionDeadline } from "./withActionDeadline";

export function clearCompletedChatAttempt<T>(ref: { current: T | null }, completed: T) {
  if (ref.current === completed) ref.current = null;
}

export async function chatMessageDigest(text: string) {
  if (!globalThis.crypto?.subtle) throw Error("Secure message recovery is unavailable in this browser.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text.trim()));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function recoveredDraftMatches(text: string, expectedDigest: string, isCurrent: () => boolean, digest = chatMessageDigest) {
  if (!isCurrent()) return null;
  const matches = !!text && await digest(text) === expectedDigest;
  return isCurrent() ? matches : null;
}

export async function sendDirectChat(text: string, begin: (digest: string) => Promise<{ requestId: string; state: "pending" | "sent" } | null>, send: (requestId: string) => Promise<unknown>, isCurrent: () => boolean) {
  if (!isCurrent()) return { state: "scope_changed" as const };
  const digest = await chatMessageDigest(text);
  if (!isCurrent()) return { state: "scope_changed" as const };
  const attempt = await withActionDeadline(begin(digest), "Message reservation timed out");
  if (!isCurrent()) return { state: "scope_changed" as const };
  if (!attempt) throw Error("Message recovery could not be confirmed.");
  if (attempt.state === "sent") return { state: "already_sent" as const, requestId: attempt.requestId };
  await withActionDeadline(send(attempt.requestId), "Message acknowledgement timed out");
  return { state: "sent" as const, requestId: attempt.requestId };
}
