export type ChatNotificationOfferStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function chatNotificationSetupUrl(bookingId: string | null) {
  return bookingId ? `/account?rental=${encodeURIComponent(bookingId)}&chatAlerts=setup#chat` : "/account?conversation=general&chatAlerts=setup#chat";
}

export function chatNotificationSetupTarget(url: URL) {
  const { searchParams } = url;
  if (url.pathname !== "/account" || url.hash !== "#chat" ||
      searchParams.getAll("chatAlerts").length !== 1 || searchParams.get("chatAlerts") !== "setup") return null;
  const rentals = searchParams.getAll("rental");
  const conversations = searchParams.getAll("conversation");
  if (!rentals.length && conversations.length === 1 && conversations[0] === "general") return "general";
  if (!conversations.length && rentals.length === 1 && rentals[0] !== "general" && /^[a-zA-Z0-9_-]{1,128}$/.test(rentals[0])) return rentals[0];
  return null;
}

export function latestAnsweredQuestionReplyId(messages: readonly { _id: unknown; sender: string; text?: string | null }[]) {
  let latestQuestionIndex = -1;
  for (let index = 0; index < messages.length; index++) {
    const message = messages[index];
    if (message.sender === "renter" && message.text?.trim()) latestQuestionIndex = index;
  }
  if (latestQuestionIndex < 0) return null;
  for (let index = latestQuestionIndex + 1; index < messages.length; index++) {
    const message = messages[index];
    if ((message.sender === "bot" || message.sender === "owner") && message.text?.trim()) return String(message._id);
  }
  return null;
}

export function visibleChatNotificationOfferAnchor(messages: readonly { _id: unknown; sender: string; text?: string | null }[], originalReplyId: string | null) {
  if (!originalReplyId) return null;
  if (messages.some(message => String(message._id) === originalReplyId)) return originalReplyId;
  return null;
}

export function isChatNotificationOfferReady(replyId: string | null, streamedReplyId: string | null, streaming: boolean) {
  return !!replyId && (!streaming || replyId === streamedReplyId);
}

export function chatNotificationOfferKey(accountId: string) {
  return `dbc_chat_notification_offer:${accountId}`;
}

function resolveStorage(storage?: ChatNotificationOfferStorage | null) {
  try {
    return storage ?? (typeof window === "undefined" ? null : window.localStorage);
  } catch {
    return null;
  }
}

export function isChatNotificationOfferDismissed(accountId: string, storage?: ChatNotificationOfferStorage | null) {
  try {
    return resolveStorage(storage)?.getItem(chatNotificationOfferKey(accountId)) === "dismissed";
  } catch {
    return false;
  }
}

export function dismissChatNotificationOffer(accountId: string, storage?: ChatNotificationOfferStorage | null) {
  try {
    resolveStorage(storage)?.setItem(chatNotificationOfferKey(accountId), "dismissed");
  } catch {}
  if (storage === undefined && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("dbc:chat-notification-offer-dismissed", { detail: accountId }));
  }
}

export function clearChatNotificationOfferDismissal(accountId: string, storage?: ChatNotificationOfferStorage | null) {
  try {
    resolveStorage(storage)?.removeItem(chatNotificationOfferKey(accountId));
  } catch {}
}
