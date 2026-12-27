"use client";
import { formatGbp } from "@/lib/pricing";
import { useChatVisualViewport } from "@/lib/useChatVisualViewport";
import { CONTACT_EMAIL } from "@/lib/site";
import { emailDeliveryStatusLabel, type EmailRecipientDeliveryStatus } from "../../../shared/emailDeliveryStatus";
import { RentalKit } from "@/components/rentals/RentalKit";
import { CompactRentalImages } from "./CompactRentalImages";
import { RentalOrderTools } from "./RentalOrderTools";
import { RestrictedIdentityAlertFailures } from "./RestrictedIdentityAlertFailures";
import { OrphanPriceRefunds } from "./OrphanPriceRefunds";
import { PossibleRestrictedIdentityMatch } from "./PossibleRestrictedIdentityMatch";
import { AccountDocuments } from "./AccountDocuments";
import { AccountControlSearch } from "./AdminControlFinder";
import { openRentalAdditionDraft, accountControls, findRentalControlTarget, focusOpenedRentalControl, openRentalCancellationDraft, openRentalLateOfferDraft, openRentalRemovalDraft, openRentalRefundDraft, openRentalReturnDraft, unavailableRentalControlMessage, type AccountControl } from "./accountControlSearch";
import { AdminGaffer } from "./AdminGaffer";
import { AdminDroneLicence } from "@/components/rentals/DroneLicence";
import { Component, Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createClientRequestId } from "@/lib/clientRequestId";
import { usePaginatedQuery_experimental, useMutation, useAction, useConvex } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import chatStyles from "@/components/rentals/RentalConversation.module.css";
import { RentalConversation } from "@/components/rentals/RentalConversation";
import { ownerConversationUrl, ownerRentalControlLabel, type AdminAlertRentalAction } from "../../../shared/ownerConversationRoute";
import { ADMIN_NOTIFICATION_CATEGORIES, categoryAlertGroups, emailAlertMessageId, emailAlertReadiness, hideIdentityFailureDuplicates, isReviewQueueAlert, unmatchedRefundAlertTarget, visibleAdminAlertCount } from "../../../shared/adminNotificationPresentation";
import { rentalStageLabel } from "../../../shared/rentalReadiness";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import {
  rentalTitle,
  rentalDate,
  RENTAL_STAGES,
  RENTAL_STAGE_LABELS,
} from "@/lib/rentalPresentation";

function gmailSyncIssue(error: string) {
  if (/^Gmail history recovery is not configured/.test(error)) {
    return { title: "Gmail history needs setup", detail: "Enable the inbox history recovery worker to import existing messages before syncing new mail.", reconnect: false };
  }
  if (/^Gmail API quota exceeded \(403\)/.test(error)) {
    return { title: "Gmail rate limit reached", detail: "The inbox will retry automatically when Gmail allows more requests. New mail stays in Gmail.", reconnect: false };
  }
  if (/^Gmail API resource unavailable \(404: message list\)/.test(error)) {
    return { title: "Gmail message listing unavailable", detail: "Check for new messages in Gmail. Reconnect if the business mailbox opens there but its messages are still missing here.", reconnect: true };
  }
  if (/^(Gmail API resource unavailable \(404:|Gmail (?:access token refresh failed|API request failed) \((?:400|401|403)\))/.test(error)) {
    return { title: "Reconnect business Gmail", detail: "Check access to the business mailbox and its info@ send-as alias.", reconnect: true };
  }
  if (/^History checkpoint expired/.test(error)) {
    return { title: "Gmail history needs recovery", detail: "Restore the missing inbox history from the sync worker. New mail stays in Gmail.", reconnect: false };
  }
  if (/^Gmail SENT replay gap/.test(error)) {
    return { title: "Sent email history needs review", detail: "Check the sent-email review in Business email settings.", reconnect: false };
  }
  if (/^(Gmail (?:OAuth client|inbound worker) is not configured|Gmail connection is unavailable|Gaffer did not complete Gmail message .+ \((?:401|403)\))/.test(error)) {
    return { title: "Gmail sync needs setup", detail: "Check the website’s Gmail settings and the connection to the inbox worker.", reconnect: false };
  }
  return { title: "Incoming Gmail is delayed", detail: "The inbox will retry automatically. New mail stays in Gmail.", reconnect: false };
}

function emailDate(timestamp?: number) {
  if (!timestamp || !Number.isFinite(timestamp)) return "Time unavailable";
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/London",
  }).format(date);
}

const EMAIL_REPLY_DEADLINE = "Email reply acknowledgement timed out";
const GMAIL_READINESS_TIMEOUT_MS = 15_000;

function emailStateLabel(state: string, fromCustomer: boolean) {
  switch (state) {
    case "processing": return fromCustomer ? "Checking incoming email" : "Sending email";
    case "replied": return "Reply accepted";
    case "handoff": return "Needs a team reply";
    case "failed": return fromCustomer ? "Incoming email needs checking" : "Email not sent";
    case "uncertain": return "Delivery unclear";
    case "superseded": return "Newer email received";
    default: return null;
  }
}

function AdminEmailBody({ text, fromCustomer }: { text: string; fromCustomer: boolean }) {
  const parts = fromCustomer ? [text] : text.split(/(?<![^\s(<])(https:\/\/(?:www\.)?dbcinemarentals\.com\/contact\/?)(?=$|\s|[.,!;:)](?=$|\s))/gi);
  return <p className="whitespace-pre-wrap text-sm leading-6 text-white/85 [overflow-wrap:anywhere]">
    {parts.map((part, index) => index % 2 === 0 ? part : <a key={index} href="https://dbcinemarentals.com/contact" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-sky-200/20 bg-sky-200/[0.08] px-2.5 text-xs font-medium text-sky-100 hover:bg-sky-200/15">
      Open contact form <span aria-hidden="true">↗</span>
    </a>)}
  </p>;
}

function GmailInboundTriage({ token }: { token: string }) {
  const [pages, setPages] = useState<Array<string | undefined>>([undefined]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const cursor = pages.at(-1);
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: result, failed } = useOptionalConvexQuery(api.gmailConnection.inboundTriage, { token, cursor, ...(readAttempt ? { readAttempt } : {}) });
  const readTimedOut = useChatReadTimeout(result === undefined && !failed ? JSON.stringify([token, cursor, readAttempt]) : null);
  const markReviewed = useMutation((api as any).gmailConnection.markInboundReviewed);
  if (failed || readTimedOut || (result === undefined && (readAttempt > 0 || pages.length > 1))) {
    return <GmailTriageReadError label="Incoming email review" loading={!failed && !readTimedOut} onRetry={() => setReadAttempt(attempt => attempt + 1)} />;
  }
  if (!result?.authorized || !result.mailbox || (!result.items.length && pages.length === 1 && !result.nextCursor)) return null;
  const { mailbox } = result;
  return <details open={pages.length > 1 || undefined} className="mb-3 rounded-2xl border border-amber-300/20 bg-amber-300/[.04] p-3">
    <summary className="cursor-pointer text-xs font-semibold text-amber-100">Incoming emails to review · {result.items.length}{result.nextCursor ? "+" : ""}</summary>
    <p className="mt-2 text-[11px] text-white/60">These messages stay in Gmail. No automatic reply was sent.</p>
    {!result.items.length && <p role="status" className="mt-2 text-xs text-white/60">No emails on this page.</p>}
    {result.items.map(item => <div key={item.messageId} className="mt-2 rounded-xl border border-white/10 bg-black/20 p-3">
      <p className="text-xs font-medium text-white/85">{item.reason === "delivery_status_report" ? "Delivery report needs checking" : item.reason === "invalid_sender" ? "Sender needs checking" : item.reason === "missing_recipient" ? "Recipient needs checking" : "Reply routing needs checking"}</p>
      <p className="mt-1 text-[11px] text-white/50">{emailDate(item.createdAt)}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#${item.threadId ? `all/${encodeURIComponent(item.threadId)}` : "inbox"}`} target="_blank" rel="noreferrer" className="rounded-lg border border-amber-200/30 px-3 py-2 text-xs text-amber-100">Open in Gmail ↗</a>
        <button type="button" disabled={!!pending} onClick={async () => { if (!window.confirm("Mark this email as checked? This does not import it or send a reply.")) return; setPending(item.messageId); setError(""); try { if (!await markReviewed({ token, mailbox, messageId: item.messageId })) setError("This email is no longer in the review queue."); } catch { setError("Could not mark this email as checked. Try again."); } finally { setPending(""); } }} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/75 disabled:opacity-50">{pending === item.messageId ? "Saving…" : "Mark checked (no reply)"}</button>
      </div>
    </div>)}
    {(pages.length > 1 || result.nextCursor) && <div className="mt-3 flex gap-2 text-xs"><button type="button" disabled={pages.length === 1} onClick={() => setPages(current => current.slice(0, -1))} className="rounded-lg border border-white/15 px-3 py-2 disabled:opacity-30">Previous</button><button type="button" disabled={!result.nextCursor} onClick={() => result.nextCursor && setPages(current => [...current, result.nextCursor])} className="rounded-lg border border-white/15 px-3 py-2 disabled:opacity-30">Next</button></div>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-200">{error}</p>}
  </details>;
}

function GmailSentTriage({ token }: { token: string }) {
  const [pages, setPages] = useState<Array<string | undefined>>([undefined]);
  const cursor = pages.at(-1);
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: result, failed } = useOptionalConvexQuery(api.gmailConnection.sentTriage, { token, cursor, ...(readAttempt ? { readAttempt } : {}) });
  const readTimedOut = useChatReadTimeout(result === undefined && !failed ? JSON.stringify([token, cursor, readAttempt]) : null);
  const retry = useMutation((api as any).gmailConnection.retrySentTriage);
  const dismiss = useMutation((api as any).gmailConnection.dismissSentTriage);
  const retryReplay = useMutation((api as any).gmailConnection.retrySentReplay);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  if (failed || readTimedOut || (result === undefined && (readAttempt > 0 || pages.length > 1))) {
    return <GmailTriageReadError label="Sent email review" loading={!failed && !readTimedOut} onRetry={() => setReadAttempt(attempt => attempt + 1)} />;
  }
  if (!result?.authorized || !result.mailbox || (!result.items.length && pages.length === 1 && !result.nextCursor && !result.replayGap && !result.inboundHistoryGap)) return null;
  const { mailbox } = result;
  return <details open={pages.length > 1 || undefined} className="mb-3 rounded-2xl border border-amber-300/20 bg-amber-300/[.04] p-3">
    <summary className="cursor-pointer text-xs font-semibold text-amber-100">Email history needs attention · {result.items.length}{result.nextCursor ? "+" : ""}</summary>
    {result.inboundHistoryGap && <p className="mt-2 rounded-xl border border-amber-300/25 bg-black/20 p-3 text-xs text-amber-100">Some earlier incoming email may be missing. Check Gmail for the complete history.</p>}
    {result.replayGap && <div className="mt-2 rounded-xl border border-amber-300/25 bg-black/20 p-3"><p className="text-xs font-semibold text-amber-100">Some sent history could not be checked</p><p className="mt-1 text-[11px] text-white/65">Incoming email continues. Check Gmail before relying on this conversation history.</p><button type="button" disabled={!!pending} onClick={async () => { setPending("replay"); setError(""); try { if (!await retryReplay({ token, mailbox })) setError("This issue is no longer available."); } catch { setError("Could not retry. Please try again."); } finally { setPending(""); } }} className="mt-2 rounded-lg border border-amber-300/25 px-2 py-1 text-[10px] text-amber-100/80 disabled:opacity-50">{pending === "replay" ? "Working…" : "Retry history check"}</button></div>}
    <p className="mt-2 text-[11px] text-white/50">These emails were not linked automatically. Check the recipient and conversation in Gmail before retrying.</p>
    {!result.items.length && (pages.length > 1 || result.nextCursor) && <p role="status" className="mt-2 text-xs text-white/60">No emails on this page.</p>}
    {result.items.map(item => <div key={item.messageId} className="mt-2 rounded-xl border border-white/10 bg-black/20 p-2.5">
      <p className="text-xs text-white/80">{item.reason || "Matching needs review"}</p><p className="mt-1 text-[10px] text-white/40">{emailDate(item.stagedAt)}</p>
      <div className="mt-2 flex flex-wrap gap-2">{result.mailbox && <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(mailbox)}#all/${encodeURIComponent(item.messageId)}`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/15 px-2 py-1 text-[10px] text-white/70">Open in Gmail ↗</a>}<button type="button" disabled={!!pending} onClick={async () => { setPending(item.messageId); setError(""); try { if (!await retry({ token, mailbox, messageId: item.messageId })) setError("This item is no longer available."); } catch { setError("Could not retry. Please try again."); } finally { setPending(""); } }} className="rounded-lg border border-amber-300/25 px-2 py-1 text-[10px] text-amber-100/80 disabled:opacity-50">{pending === item.messageId ? "Working…" : "Retry matching"}</button><button type="button" disabled={!!pending} onClick={async () => { if (!window.confirm("Remove from this queue? The email stays in Gmail and will not be imported automatically.")) return; setPending(item.messageId); setError(""); try { if (!await dismiss({ token, mailbox, messageId: item.messageId })) setError("This item is no longer available."); } catch { setError("Could not remove this item. Please try again."); } finally { setPending(""); } }} className="rounded-lg border border-white/15 px-2 py-1 text-[10px] text-white/65 disabled:opacity-50">Remove from queue</button></div>
    </div>)}
    {(pages.length > 1 || result.nextCursor) && <div className="mt-3 flex gap-2 text-[11px]"><button type="button" disabled={pages.length === 1} onClick={() => setPages(current => current.slice(0, -1))} className="rounded-lg border border-white/15 px-2 py-1 disabled:opacity-30">Previous</button><button type="button" disabled={!result.nextCursor} onClick={() => result.nextCursor && setPages(current => [...current, result.nextCursor])} className="rounded-lg border border-white/15 px-2 py-1 disabled:opacity-30">Next</button></div>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-200">{error}</p>}
  </details>;
}

function GmailTriageReadError({ label, loading, onRetry }: { label: string; loading: boolean; onRetry: () => void }) {
  return <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 px-3 py-1 text-xs text-amber-100/80">
    <span>{label} {loading ? "loading…" : "unavailable"}</span>
    <button type="button" aria-label={loading ? `Checking ${label.toLowerCase()}` : `Retry ${label.toLowerCase()}`} aria-disabled={loading} className={chatStyles.inboxRecoveryButton} onClick={() => { if (!loading) onRetry(); }}>{loading ? "Checking…" : "Retry"}</button>
  </div>;
}

type EmailReplyState = {
  draft: string;
  sending: boolean;
  error: string;
  sent: false | "current" | "previous";
  repeatPending: boolean;
  separateChat: { text: string; requestId: string; forceRepeat: boolean } | null;
};

const emptyEmailReply: EmailReplyState = { draft: "", sending: false, error: "", sent: false, repeatPending: false, separateChat: null };

function useEmailReplies() {
  const [replies, setReplies] = useState<Record<string, EmailReplyState>>({});
  const sendingThreads = useRef(new Set<string>());
  const replyAttempts = useRef(new Map<string, { text: string; replyId: string; forceRepeat: boolean }>());
  const hasUnfinishedReply = Object.values(replies).some(reply => reply.draft.trim() || reply.sending);
  useEffect(() => {
    if (!hasUnfinishedReply) return;
    const protectReply = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protectReply);
    return () => window.removeEventListener("beforeunload", protectReply);
  }, [hasUnfinishedReply]);
  const updateReply = useCallback((key: string, update: (reply: EmailReplyState) => Partial<EmailReplyState>) => {
    setReplies(current => {
      const reply = current[key] ?? emptyEmailReply;
      return { ...current, [key]: { ...reply, ...update(reply) } };
    });
  }, []);
  return { replies, sendingThreads, replyAttempts, updateReply };
}

function EmailConversationPanel({
  token,
  threadId,
  onOpenRenterChat,
  replyState,
  threadReadAttempt,
  retryRead,
  alertTarget,
  onAlertTargetReady,
}: {
  token: string;
  threadId: any;
  onOpenRenterChat: (accountId: string, bookingId?: string) => void;
  replyState: ReturnType<typeof useEmailReplies>;
  threadReadAttempt: number;
  retryRead: () => void;
  alertTarget: EmailAlertTarget | null;
  onAlertTargetReady: (target: EmailAlertTarget, ready: boolean) => void;
}) {
  const { data, failed: threadQueryFailed } = useOptionalConvexQuery(api.emailInbox.adminThread, {
    token, threadId, ...(threadReadAttempt ? { readAttempt: threadReadAttempt } : {}),
    ...(alertTarget?.messageId ? { highlightMessageId: alertTarget.messageId } : {}),
  });
  const threadReadTimedOut = useChatReadTimeout(data === undefined && !threadQueryFailed
    ? JSON.stringify([token, threadId, threadReadAttempt])
    : null);
  const threadReadFailed = threadQueryFailed || threadReadTimedOut;
  const sendOwnerReply = useAction(api.emailInbox.sendOwnerReply);
  const markRead = useMutation(api.emailInbox.markRead);
  const [readAttempt, setReadAttempt] = useState(0);
  const [readMarkerFailed, setReadMarkerFailed] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);
  const messageLog = useRef<HTMLDivElement>(null);
  const pinnedToLatest = useRef(true);
  const [readingLatest, setReadingLatest] = useState(true);
  const previousInboundMessage = useRef<string | null>(null);
  const [unseenEmail, setUnseenEmail] = useState(false);
  const convex = useConvex();
  const [history, setHistory] = useState<{ messages: NonNullable<FunctionReturnType<typeof api.emailInbox.adminThread>["messages"]>; cursor: string | null } | null>(null);
  const [historyState, setHistoryState] = useState<"loading" | "failed" | null>(null);
  const historyScrollOffset = useRef<number | null>(null);
  const { replies, sendingThreads, replyAttempts, updateReply } = replyState;
  const threadKey = String(threadId);
  const { draft, sending, error, sent, repeatPending, separateChat } = replies[threadKey] ?? emptyEmailReply;
  const replyConfigured = data?.authorized === true && data.replyConfigured === true;
  const outboundSenderAddress = data?.authorized === true ? data.outboundSenderAddress : null;
  const replySetupStatus = data?.authorized === true ? data.replySetupStatus : undefined;
  const replyDeliveryStatus = data?.authorized === true ? data.replyDeliveryStatus : null;
  const thread = data?.authorized ? data.thread : null;
  const recentMessages = data?.authorized ? data.messages : [];
  const [dismissedAlertSource, setDismissedAlertSource] = useState<EmailAlertTarget | null>(null);
  const recentMessageIds = new Set(recentMessages.map(message => message._id));
  const timeline = history ? [...history.messages.filter(message => !recentMessageIds.has(message._id)), ...recentMessages] : recentMessages;
  const alertMessage = data?.authorized && "highlightedMessage" in data ? data.highlightedMessage : null;
  const highlighted = alertTarget && alertTarget !== dismissedAlertSource && alertMessage?._id === alertTarget.messageId ? alertMessage : null;
  const highlightedOutsidePage = !!highlighted && !timeline.some(message => message._id === highlighted._id);
  const messages = highlightedOutsidePage && highlighted ? [highlighted, ...timeline] : timeline;
  const [followingAlertSource, setFollowingAlertSource] = useState(false);
  const handledAlertTarget = useRef<EmailAlertTarget | null>(null);
  const historyCursor = history ? history.cursor : data?.historyCursor;
  const latestMessageId = timeline.at(-1)?._id;
  const crossPending = !!separateChat && separateChat.text === draft.trim();
  const unreadEmailVersion = thread?.lastInboundMessageId ?? thread?.latestInboundMessageId;
  const unreadInboundLoaded = !unreadEmailVersion || timeline.some(message =>
    message.direction === "in" && message._id === unreadEmailVersion,
  );
  const latestInboundEmailId = unreadEmailVersion ?? recentMessages.findLast(message => message.direction === "in")?._id;
  const unread = thread?.unreadOwner ?? 0;
  const observedAt = thread?.updatedAt;
  const detailsDialog = useRef<HTMLDialogElement>(null);
  const replyInput = useRef<HTMLTextAreaElement>(null);
  const sendConfirmation = useRef<HTMLDivElement>(null);
  const threadHeading = useRef<HTMLHeadingElement>(null);
  const threadReadStatus = useRef<HTMLDivElement>(null);
  const refreshReplyStatus = useRef<HTMLButtonElement>(null);
  const restoreThreadFocus = useRef(false);
  const restoreReplyFocus = useRef(false);

  useLayoutEffect(() => {
    if (!alertTarget?.messageId || handledAlertTarget.current === alertTarget || data === undefined || threadReadFailed || (thread && thread._id !== threadId)) return;
    if (!highlighted) {
      if (!data.authorized || !thread || "highlightedMessage" in data) onAlertTargetReady(alertTarget, false);
      return;
    }
    const target = Array.from(messageLog.current?.querySelectorAll<HTMLElement>("[data-email-message-id]") ?? [])
      .find(node => node.dataset.emailMessageId === alertTarget.messageId);
    if (!target) return;
    restoreThreadFocus.current = false;
    handledAlertTarget.current = alertTarget;
    pinnedToLatest.current = false;
    setFollowingAlertSource(true);
    setReadingLatest(false);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    onAlertTargetReady(alertTarget, true);
  }, [alertTarget, data, highlighted, onAlertTargetReady, thread?._id, threadId, threadReadFailed]);

  useLayoutEffect(() => {
    if (!restoreReplyFocus.current) return;
    const active = document.activeElement;
    if (active !== document.body && active !== threadReadStatus.current && active !== refreshReplyStatus.current) {
      restoreReplyFocus.current = false;
      return;
    }
    if (threadReadFailed || data === undefined || !thread) {
      threadReadStatus.current?.focus({ preventScroll: true });
      if (data !== undefined) restoreReplyFocus.current = false;
      return;
    }
    restoreReplyFocus.current = false;
    const target = replyDeliveryStatus ? refreshReplyStatus.current : replyConfigured ? replyInput.current : threadHeading.current;
    target?.focus({ preventScroll: true });
  }, [data, replyConfigured, replyDeliveryStatus, thread, threadReadFailed]);

  useLayoutEffect(() => {
    if (!restoreThreadFocus.current) return;
    const active = document.activeElement;
    if (active !== document.body && active !== threadReadStatus.current) {
      restoreThreadFocus.current = false;
      return;
    }
    if (threadReadFailed || data === undefined || !thread) {
      threadReadStatus.current?.focus({ preventScroll: true });
      if (threadReadFailed || data !== undefined) restoreThreadFocus.current = false;
      return;
    }
    restoreThreadFocus.current = false;
    threadHeading.current?.focus({ preventScroll: true });
  }, [data, thread, threadReadFailed]);

  useLayoutEffect(() => {
    const log = messageLog.current;
    if (!log) return;
    if (historyScrollOffset.current !== null) {
      log.scrollTop = log.scrollHeight - historyScrollOffset.current;
      historyScrollOffset.current = null;
    } else if (pinnedToLatest.current) log.scrollTop = log.scrollHeight;
    if (latestInboundEmailId && previousInboundMessage.current !== null &&
      previousInboundMessage.current !== latestInboundEmailId && !pinnedToLatest.current) setUnseenEmail(true);
    previousInboundMessage.current = latestInboundEmailId ?? "";
  }, [latestMessageId, latestInboundEmailId, timeline.length, history]);

  useLayoutEffect(() => {
    if (!repeatPending && !crossPending) return;
    const confirmation = sendConfirmation.current;
    confirmation?.scrollIntoView({ block: "nearest", inline: "nearest" });
    confirmation?.querySelector<HTMLButtonElement>("[data-keep-email-draft]")?.focus({ preventScroll: true });
  }, [repeatPending, crossPending]);

  function keepReplyDraft() {
    updateReply(threadKey, () => ({ repeatPending: false, separateChat: null }));
    replyInput.current?.focus();
  }

  async function loadOlderEmails() {
    if (!historyCursor || historyState === "loading") return;
    setHistoryState("loading");
    try {
      const page = await withActionDeadline(
        convex.query(api.emailInbox.adminThread, { token, threadId, historyCursor }),
        "Earlier emails timed out",
      );
      if (!page.authorized || !page.thread) throw Error("Email history unavailable");
      const log = messageLog.current;
      if (log) historyScrollOffset.current = log.scrollHeight - log.scrollTop;
      setHistory(current => {
        const byId = new Map([...page.messages, ...(current?.messages ?? []), ...recentMessages].map(message => [message._id, message]));
        return { messages: [...byId.values()], cursor: page.historyCursor };
      });
      setHistoryState(null);
    } catch {
      setHistoryState("failed");
    }
  }

  useEffect(() => {
    const syncVisibility = () => setPageVisible(document.visibilityState === "visible");
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  useEffect(() => {
    if (!pageVisible || document.visibilityState !== "visible" || followingAlertSource || (alertTarget?.messageId && handledAlertTarget.current !== alertTarget) || !readingLatest || !pinnedToLatest.current ||
      !unread || !unreadInboundLoaded || observedAt === undefined) return;
    let active = true;
    setReadMarkerFailed(false);
    void withActionDeadline(
      markRead({ token, threadId, observedAt, ...(unreadEmailVersion ? { inboundMessageId: unreadEmailVersion } : {}) }),
      "Email read status timed out",
    ).then(result => {
      if (active && result.stale) setReadMarkerFailed(true);
    }).catch(() => {
      if (active) setReadMarkerFailed(true);
    });
    return () => { active = false; };
  }, [pageVisible, followingAlertSource, alertTarget, readingLatest, unread, unreadInboundLoaded, observedAt, unreadEmailVersion, threadId, token, markRead, readAttempt]);

  useEffect(() => {
    if (sending) return;
    const attempt = replyAttempts.current.get(threadKey);
    if (!attempt) return;
    const providerId = `out:email-owner:${threadKey}:${attempt.replyId}`;
    const confirmed = recentMessages.some(message =>
      message.direction === "out" && message.state === "sent" &&
      message.providerId === providerId && message.text === attempt.text,
    );
    if (!confirmed) return;
    replyAttempts.current.delete(threadKey);
    updateReply(threadKey, current => current.draft.trim() === attempt.text
      ? { draft: "", sent: "current", error: "", repeatPending: false, separateChat: null }
      : { sent: "previous", error: "" });
  }, [sending, recentMessages, replyAttempts, threadKey, updateReply]);

  async function sendReply(forceRepeat = false, separateFromChatRequestId?: string) {
    const text = draft.trim();
    if (!text || !replyConfigured || replyDeliveryStatus || sendingThreads.current.has(threadKey)) return;
    if (separateFromChatRequestId && (!separateChat || separateChat.text !== text || separateChat.requestId !== separateFromChatRequestId || separateChat.forceRepeat !== forceRepeat)) return;
    const previousAttempt = replyAttempts.current.get(threadKey);
    const attempt = previousAttempt?.text === text && previousAttempt.forceRepeat === forceRepeat
      ? previousAttempt
      : { text, replyId: createClientRequestId(), forceRepeat };
    replyAttempts.current.set(threadKey, attempt);
    sendingThreads.current.add(threadKey);
    updateReply(threadKey, () => ({ sending: true, error: "", sent: false }));
    try {
      const result = await withActionDeadline(
        sendOwnerReply({ token, threadId, replyId: attempt.replyId, text, ...(forceRepeat ? { forceRepeat: true } : {}), ...(separateFromChatRequestId ? { separateFromChatRequestId } : {}) }),
        EMAIL_REPLY_DEADLINE,
      );
      if (result.alreadySent) {
        updateReply(threadKey, current => current.draft.trim() === text ? { separateChat: null, repeatPending: true } : {});
        return;
      }
      if (result.uncertain) {
        updateReply(threadKey, current => ({
          error: current.draft.trim() === text
            ? "Delivery unclear — check before sending again."
            : "The earlier email may have reached the renter. Check its delivery status before sending this draft.",
        }));
        return;
      }
      if (!result.ok) {
        const error = result.recipientChanged
          ? "The email thread or recipient changed. Refresh the conversation before sending."
          : result.busy
            ? "This reply is still sending. Wait a moment, then check the thread."
            : "The email reply could not be sent. Your draft is still here.";
        updateReply(threadKey, () => ({ error }));
        return;
      }
      if (replyAttempts.current.get(threadKey)?.replyId === attempt.replyId) replyAttempts.current.delete(threadKey);
      updateReply(threadKey, current => current.draft.trim() === text
        ? { draft: "", sent: "current", repeatPending: false, separateChat: null }
        : { sent: "previous" });
    } catch (cause) {
      const data = (cause as { data?: { code?: unknown; channel?: unknown; requestId?: unknown } })?.data;
      if (data?.code === "OWNER_CROSS_CHANNEL_REVIEW" && data.channel === "chat" && typeof data.requestId === "string" && data.requestId) {
        const requestId = data.requestId;
        updateReply(threadKey, current => current.draft.trim() === text ? { separateChat: { text, requestId, forceRepeat } } : {});
      } else updateReply(threadKey, current => current.draft.trim() === text
        ? { error: cause instanceof Error && cause.message === EMAIL_REPLY_DEADLINE
          ? "Still waiting for the email result. Retry this draft to check the same send."
          : "Couldn’t confirm the email was sent. Draft kept. Retry when ready." }
        : { error: "The earlier email reply did not complete. Check the thread before sending this draft." });
    } finally {
      sendingThreads.current.delete(threadKey);
      updateReply(threadKey, () => ({ sending: false }));
    }
  }

  function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!repeatPending && !crossPending) void sendReply();
  }

  if (threadReadFailed) {
    return <div ref={threadReadStatus} tabIndex={-1} role="alert" className="grid min-h-0 flex-1 place-content-center gap-1 rounded-3xl border border-rose-300/15 p-5 text-center text-sm text-rose-100/75">
      <p className="font-medium">Couldn’t load this email.</p>
      <button type="button" onClick={event => {
        const keepFocus = document.activeElement === event.currentTarget;
        if (!restoreReplyFocus.current) restoreThreadFocus.current = keepFocus;
        if (keepFocus) threadReadStatus.current?.focus({ preventScroll: true });
        retryRead();
      }} className="mx-auto mt-2 min-h-11 rounded-xl border border-rose-100/20 px-3 text-xs text-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-100">Retry loading email</button>
    </div>;
  }
  if (data === undefined) {
    return <div ref={threadReadStatus} tabIndex={-1} role="status" className="grid min-h-0 flex-1 place-content-center rounded-3xl border border-sky-300/15 p-5 text-center text-sm text-sky-100/70">Opening email…</div>;
  }
  if (!data.authorized || !thread) {
    return <div ref={threadReadStatus} tabIndex={-1} role="status" className="grid min-h-0 flex-1 place-content-center rounded-3xl border border-rose-300/15 p-5 text-center text-sm text-rose-100/60">This email thread is unavailable.</div>;
  }

  const rentalNavigation = data.rentalNavigation;
  const canOpenRelatedChat = thread.bookingId ? !!rentalNavigation : !!thread.accountId;
  const chatTargetLabel = rentalNavigation ? "Open rental conversation" : "Open renter chat";
  function openRelatedChat() {
    const accountId = rentalNavigation?.accountId ?? thread?.accountId;
    if (!accountId) return;
    detailsDialog.current?.close();
    onOpenRenterChat(String(accountId), rentalNavigation ? String(rentalNavigation.bookingId) : undefined);
  }
  return (
    <section aria-label="Email conversation" className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-sky-300/15 bg-slate-950/70">
      <header className="border-b border-white/10 bg-white/[0.025] p-3 sm:px-5 sm:py-4 [@media(max-height:500px)]:py-2">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between">
          <div className="min-w-0 sm:flex-[1_1_12rem]">
            <h3 ref={threadHeading} tabIndex={-1} className="line-clamp-2 text-base font-semibold leading-5 text-white [overflow-wrap:anywhere] focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky-100 sm:text-lg" title={thread.subject || undefined}>{thread.subject || "Customer email"}</h3>
            <p className="mt-1 truncate text-xs text-white/65" title={[thread.name, thread.email].filter(Boolean).join(" · ")}>{thread.name ? `${thread.name} · ` : ""}{thread.email}</p>
            {thread.status === "human_requested" && <p role="status" className="mt-3 inline-flex rounded-full border border-rose-300/25 bg-rose-300/[0.08] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-rose-100 [@media(max-height:500px)]:mt-1 [@media(max-height:500px)]:py-0">Human requested · urgent</p>}
            {thread.status === "closed" && <p role="status" className="mt-3 inline-flex rounded-full border border-emerald-300/25 bg-emerald-300/[0.08] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-emerald-100">Resolved by Gaffer</p>}
          </div>
          <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          <button type="button" aria-label="Email details" aria-haspopup="dialog" onClick={() => detailsDialog.current?.showModal()} className="inline-flex min-h-11 items-center gap-1.5 self-center rounded-xl border border-sky-300/20 bg-sky-300/[0.05] px-2.5 text-xs font-medium text-sky-100 hover:bg-sky-300/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-100">
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4 shrink-0"><circle cx="10" cy="10" r="7"/><path d="M10 9v4.25m0-7v1" strokeLinecap="round"/></svg>Details
          </button>
          {canOpenRelatedChat && (
            <button type="button" onClick={openRelatedChat} className="col-span-full min-h-11 justify-self-start rounded-full border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-2 text-xs text-emerald-100/80 hover:bg-emerald-300/[0.12] [@media(max-height:500px)]:hidden">
              {chatTargetLabel}
            </button>
          )}
          </div>
        </div>
        {readMarkerFailed && !!thread.unreadOwner && <div role="status" className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-100/20 bg-amber-100/[.04] px-3 text-xs text-amber-100/80">
          <span>Couldn’t mark as read.</span>
          <button type="button" className="min-h-11 font-medium underline underline-offset-2" onClick={() => { setReadMarkerFailed(false); setReadAttempt(attempt => attempt + 1); }}>Mark as read</button>
        </div>}
      </header>
      <dialog ref={detailsDialog} aria-labelledby="admin-email-details-title" className="m-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-3xl border border-sky-200/20 bg-[#17191d] p-0 text-white shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm">
        <div className="flex max-h-[85dvh] min-w-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-sky-200/10 px-4 py-2.5">
            <h4 id="admin-email-details-title" className="font-semibold">Email details</h4>
            <button type="button" onClick={() => detailsDialog.current?.close()} className="min-h-[44px] shrink-0 rounded-xl border border-white/15 px-3 text-xs hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-100">Close</button>
          </div>
          <div data-testid="email-details-scroll" role="region" aria-label="Sender and subject" tabIndex={0} className="min-h-0 overflow-y-auto overscroll-contain px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-100">
            <dl className="grid gap-4 text-sm">
              <div>
                <dt className="mb-1 text-xs text-sky-100/65">Contact</dt>
                <dd className="select-all text-sky-100/85 [overflow-wrap:anywhere]">{thread.email}</dd>
                {thread.name && <dd className="mt-1 [overflow-wrap:anywhere]">{thread.name}</dd>}
              </div>
              {replyConfigured && outboundSenderAddress && <div>
                <dt className="mb-1 text-xs text-sky-100/65">Reply from</dt>
                <dd className="select-all text-sky-100/85 [overflow-wrap:anywhere]">{outboundSenderAddress}</dd>
              </div>}
              <div>
                <dt className="mb-1 text-xs text-sky-100/65">Subject</dt>
                <dd className="[overflow-wrap:anywhere]">{thread.subject || "Customer email"}</dd>
              </div>
            </dl>
          </div>
          {canOpenRelatedChat && <div className="shrink-0 border-t border-sky-200/10 px-4 py-2.5 [@media(min-height:501px)]:hidden">
            <button type="button" onClick={openRelatedChat} className="min-h-[44px] w-full rounded-xl border border-emerald-300/20 bg-emerald-300/[0.06] px-3 text-xs text-emerald-100 hover:bg-emerald-300/[0.12]">
              {chatTargetLabel}
            </button>
          </div>}
        </div>
      </dialog>

      <div
        ref={messageLog}
        onScroll={(event) => {
          const log = event.currentTarget;
          pinnedToLatest.current = log.scrollHeight - log.clientHeight - log.scrollTop < 64;
          setReadingLatest(pinnedToLatest.current);
          if (pinnedToLatest.current) setUnseenEmail(false);
        }}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-3 sm:p-6"
        aria-live="polite"
      >
        {historyCursor && <div className="text-center">
          <button type="button" data-testid="load-older-emails" disabled={historyState === "loading"} onClick={() => void loadOlderEmails()} className="min-h-11 rounded-xl border border-sky-300/20 px-3 text-xs text-sky-100 hover:bg-sky-300/10 disabled:opacity-50">
            {historyState === "loading" ? "Loading earlier emails…" : historyState === "failed" ? "Retry loading earlier emails" : "Load earlier emails"}
          </button>
        </div>}
        {followingAlertSource && <button type="button" className="min-h-11 rounded-xl border border-sky-300/20 px-3 text-xs text-sky-100" onClick={() => {
          pinnedToLatest.current = true;
          setReadingLatest(true);
          setFollowingAlertSource(false);
          setDismissedAlertSource(alertTarget);
          window.history.replaceState(null, "", ownerConversationUrl({ emailThreadId: String(threadId) }));
          const log = messageLog.current;
          if (log) log.scrollTop = log.scrollHeight;
          threadHeading.current?.focus({ preventScroll: true });
        }}>Go to latest email</button>}
        {!messages.length && <p className="text-sm text-white/40">No messages in this email thread.</p>}
        {messages.map((message: any) => {
          const fromCustomer = message.direction === "in";
          const subject = message.subject?.trim();
          const showSubject = fromCustomer && subject && subject !== thread.subject?.trim();
          const messageStateLabel = emailStateLabel(message.state, fromCustomer);
          const recipient = (message.recipient ?? thread.email)?.trim().toLowerCase();
          const receipts: EmailRecipientDeliveryStatus[] = fromCustomer ? [] : message.recipientDeliveryStatuses ?? [];
          const primaryReceipt = receipts.find(
            (delivery: EmailRecipientDeliveryStatus) => delivery.recipient === recipient,
          );
          const recipientStatus = primaryReceipt?.status;
          const orderedReceipts = primaryReceipt
            ? [primaryReceipt, ...receipts.filter(delivery => delivery !== primaryReceipt)]
            : receipts;
          const deliveryUnconfirmed = !fromCustomer && message.state === "sent" &&
            message.deliveryCheckStatus === "unconfirmed" &&
            (!recipientStatus || recipientStatus === "delivery_delayed");
          return (
            <article key={message._id} tabIndex={highlighted?._id === message._id ? -1 : undefined} data-email-message-id={message._id} className={`max-w-[92%] rounded-2xl border p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200 ${fromCustomer ? "mr-auto border-white/[0.08] bg-white/[0.035]" : "ml-auto border-sky-300/15 bg-sky-300/[0.07]"}`}>
              {highlighted?._id === message._id && <p className="mb-2 text-xs font-semibold text-amber-200">{highlightedOutsidePage ? "Earlier email from alert" : "Email from alert"}</p>}
              <div className="mb-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-white/45">
                <div className="flex min-w-0 max-w-full items-baseline gap-2">
                  <span className={`min-w-0 truncate ${fromCustomer ? "text-white/70" : "text-sky-100/80"}`} title={fromCustomer ? thread.name || thread.email : undefined}>{fromCustomer ? (thread.name || thread.email) : "DB Cinema"}</span>
                  <span aria-hidden="true">·</span>
                  <time className="shrink-0" dateTime={Number.isFinite(new Date(message.at).getTime()) ? new Date(message.at).toISOString() : undefined}>{emailDate(message.at)}</time>
                </div>
                {messageStateLabel && <span className={`rounded-full px-2 py-0.5 ${message.state === "uncertain" ? "border border-amber-200/25 bg-amber-200/15 font-semibold text-amber-50" : "bg-amber-200/10 text-amber-100/70"}`}>{messageStateLabel}</span>}
                {deliveryUnconfirmed && <span className="rounded-full border border-amber-200/25 bg-amber-200/10 px-2 py-0.5 text-amber-50/85">Delivery unconfirmed</span>}
                {!deliveryUnconfirmed && !fromCustomer && message.state === "sent" && !recipientStatus && (
                  <span className="rounded-full border border-sky-200/15 bg-sky-200/[0.06] px-2 py-0.5 text-sky-100/65">
                    {message.resendEmailId ? "Awaiting delivery status" : message.transport === "gmail" ? "Accepted by Gmail · delivery unconfirmed" : "Provider accepted · status unavailable"}
                  </span>
                )}
                {orderedReceipts.map(delivery => {
                  if (deliveryUnconfirmed && delivery.status === "delivery_delayed" &&
                      delivery.recipient === recipient) return null;
                  const failed = ["bounced", "suppressed", "failed", "complained"].includes(delivery.status);
                  if (failed) return (
                    <details key={`${delivery.recipient}:${delivery.eventId}`} onToggle={event => {
                      if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                    }} className="min-w-0 max-w-full rounded-xl border border-rose-300/20 bg-rose-300/[0.06] text-rose-100/85">
                      <summary className="cursor-pointer rounded-xl px-2.5 py-1.5 font-medium outline-offset-2 focus-visible:outline [overflow-wrap:anywhere]">
                        {emailDeliveryStatusLabel(delivery.status)} · {delivery.recipient}
                      </summary>
                      <div className="space-y-1 border-t border-rose-300/15 px-2.5 py-2 text-xs leading-4 [overflow-wrap:anywhere]">
                        <p className="text-rose-100/75">{delivery.reason || "The provider did not share a reason."}</p>
                        <p className="text-rose-100/75">{delivery === primaryReceipt ? "Contact the renter another way." : "Check the copied address."}</p>
                      </div>
                    </details>
                  );
                  return (
                    <span
                      key={`${delivery.recipient}:${delivery.eventId}`}
                      title={delivery.reason ? `${delivery.recipient}: ${delivery.reason}` : delivery.recipient}
                      className={`min-w-0 max-w-full rounded-xl border px-2 py-0.5 [overflow-wrap:anywhere] ${delivery.status === "delivered" ? "border-emerald-300/20 bg-emerald-300/[0.06] text-emerald-100/75" : "border-amber-300/20 bg-amber-300/[0.06] text-amber-100/75"}`}
                    >
                      {emailDeliveryStatusLabel(delivery.status)} · {delivery.recipient}
                    </span>
                  );
                })}
              </div>
              {showSubject && <p className="mb-2 text-xs font-medium text-white/60 [overflow-wrap:anywhere]">Subject: {subject}</p>}
              <AdminEmailBody text={message.text} fromCustomer={fromCustomer} />
            </article>
          );
        })}
      </div>
      {unseenEmail && <div className="shrink-0 border-t border-sky-300/10 bg-sky-300/[0.06] text-center">
        <button type="button" onClick={() => {
          const log = messageLog.current;
          if (log) log.scrollTop = log.scrollHeight;
          pinnedToLatest.current = true;
          setReadingLatest(true);
          setUnseenEmail(false);
        }} className="min-h-11 px-3 text-xs font-medium text-sky-100 hover:underline">
          Jump to latest email ↓
        </button>
      </div>}

      <form onSubmit={submitReply} className="max-h-[55%] shrink-0 overflow-y-auto overscroll-contain border-t border-sky-300/10 bg-white/[0.02] p-3 sm:p-5 [@media(max-height:500px)]:p-2.5">
        {replyDeliveryStatus && <div className={`mb-3 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border px-3 py-2 text-xs leading-5 ${replyDeliveryStatus === "uncertain" ? "border-amber-200/25 bg-amber-200/[0.08] text-amber-50" : "border-sky-200/20 bg-sky-200/[0.06] text-sky-100/80"}`}>
          <p role="status">{replyDeliveryStatus === "uncertain" ? "The earlier reply may have reached the renter. Sending is paused." : "An email reply is already sending."}</p>
          <button ref={refreshReplyStatus} type="button" className="min-h-11 underline underline-offset-4" onClick={event => {
            restoreReplyFocus.current = document.activeElement === event.currentTarget;
            retryRead();
          }}>Refresh email status</button>
        </div>}
        <label htmlFor="email-owner-reply" className="mb-2 block text-xs font-medium text-white/65 [@media(max-height:500px)]:sr-only">Reply by email</label>
        <textarea ref={replyInput} id="email-owner-reply" value={draft} disabled={!replyConfigured} aria-keyshortcuts="Control+Enter Meta+Enter" onKeyDown={(event) => {
          if (event.key !== "Enter" || (!event.ctrlKey && !event.metaKey) ||
            event.altKey || event.shiftKey || event.repeat || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }} onChange={(event) => {
          const nextDraft = event.target.value;
          const nextText = nextDraft.trim().slice(0, 12_000);
          updateReply(threadKey, current => ({
            draft: nextDraft,
            error: current.draft.trim() === nextText ? current.error : "",
            sent: false,
            repeatPending: false,
            separateChat: null,
          }));
        }} rows={3} maxLength={12000} placeholder={replyDeliveryStatus === "uncertain" ? "Delivery unclear — check before sending again" : replyDeliveryStatus === "sending" ? "Email reply is sending…" : replyConfigured ? "Write an email reply…" : "Email replies are temporarily unavailable"} className="block max-h-[clamp(4rem,20dvh,12rem)] w-full resize-y rounded-2xl border border-white/10 bg-black/20 p-3 text-[16px] leading-6 text-white outline-none placeholder:text-white/25 focus:border-sky-300/35 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm [@media(max-height:500px)]:max-h-12 [@media(max-height:500px)]:resize-none [@media(max-height:500px)]:p-2" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 [@media(max-height:500px)]:mt-2 [@media(max-height:500px)]:gap-x-2">
          <div className="min-w-0 flex-1">
            {error
              ? <p role="alert" className="text-xs leading-4 text-rose-200">{error}</p>
              : sent
                ? <p role="status" className="text-xs leading-4 text-sky-100/80">{sent === "previous" ? "Previous reply accepted by email provider" : "Email accepted by provider"}</p>
                : replyConfigured
                  ? <div className="grid gap-0.5 text-xs leading-4 text-white/65 [overflow-wrap:anywhere]">
                      <p data-email-address="to">To {thread.email}</p>
                      {outboundSenderAddress && <p data-email-address="from" className="text-white/50">From {outboundSenderAddress}</p>}
                    </div>
                  : <p className="text-xs text-white/60 [overflow-wrap:anywhere]">{replySetupStatus === "missing_business_sender" ? "Business email sending is not configured." : "Email reply routing is not configured yet."}</p>}
          </div>
          <button type="submit" title="Send email reply (Ctrl+Enter or ⌘+Enter)" disabled={!replyConfigured || !!replyDeliveryStatus || sending || repeatPending || crossPending || !draft.trim()} className="min-h-[44px] shrink-0 rounded-full bg-sky-200 px-3 py-2 text-xs font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40">{sending ? "Sending…" : replyDeliveryStatus ? "Reply paused" : "Send email"}</button>
        </div>
        {repeatPending && !crossPending && <div ref={sendConfirmation} role="alert" className="mt-3 rounded-xl border border-amber-200/25 bg-amber-200/[.08] p-3 text-xs text-amber-50">
          <p>An identical reply was already accepted. Check the thread before sending it again.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={sending || !!replyDeliveryStatus} onClick={() => void sendReply(true)} className="min-h-11 rounded-full border border-amber-200/40 px-3 font-semibold disabled:opacity-40">Send the same reply again</button>
            <button type="button" data-keep-email-draft onClick={keepReplyDraft} className="min-h-11 rounded-full px-3 text-white/75">Keep draft</button>
          </div>
        </div>}
        {crossPending && separateChat && <div ref={sendConfirmation} role="alert" data-testid="email-cross-channel-confirmation" className="mt-3 rounded-xl border border-amber-200/25 bg-amber-200/[.08] p-3 text-xs text-amber-50"><p>A chat message is still being checked. It may have reached the renter, and this separate email may also reach them. Review before sending.</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={sending || !!replyDeliveryStatus} onClick={() => void sendReply(separateChat.forceRepeat, separateChat.requestId)} className="min-h-11 rounded-full border border-amber-200/40 px-3 font-semibold disabled:opacity-40">Send separate email</button><button type="button" data-keep-email-draft disabled={sending} onClick={keepReplyDraft} className="min-h-11 rounded-full px-3 text-white/70">Keep draft without sending</button></div></div>}
      </form>
    </section>
  );
}

function useInboxReadRetry(target: string | null) {
  const [retryTarget, setRetryTarget] = useState<string | null>(null);
  const retrying = retryTarget !== null && retryTarget === target;
  useEffect(() => {
    if (retryTarget !== null) setRetryTarget(null);
  }, [retryTarget]);
  return [retrying, () => setRetryTarget(target)] as const;
}

class AuxiliaryInboxBoundary extends Component<{ label: string; children: ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <div role="status" className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 text-xs text-amber-100/80">
      <span>{this.props.label} unavailable</span>
      <button type="button" aria-label={`Retry ${this.props.label.toLowerCase()}`} className={chatStyles.inboxRecoveryButton} onClick={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))}>Retry</button>
    </div>;
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

function InboxMessageHistory({ token, search, onOpen }: {
  token: string;
  search: string;
  onOpen: (opener: HTMLButtonElement, accountId: string, bookingId: string | undefined, messageId: string) => void;
}) {
  const [readAttempt, setReadAttempt] = useState(0);
  const history = usePaginatedQuery_experimental({
    query: api.rentalChat.searchOwnerMessageHistory,
    args: { token, search, ...(readAttempt ? { readAttempt } : {}) },
    initialNumItems: 30,
  });
  const matches = history.data ?? [];
  const timedOut = useChatReadTimeout(history.status === "pending" ? JSON.stringify([token, search, readAttempt]) : null);
  const failed = history.status === "error" || timedOut;
  return <section aria-label="Website message history results" className="space-y-2 pb-3">
    <p className="px-1 text-xs text-white/45">Website message history · all conversations</p>
    {matches.map(match => <button key={match.id} type="button"
      onClick={event => onOpen(event.currentTarget, String(match.accountId), match.bookingId ? String(match.bookingId) : undefined, String(match.id))}
      className="w-full rounded-xl border border-white/10 bg-white/[.025] p-3 text-left hover:bg-white/[.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-200">
      <span className="block truncate text-sm font-medium text-white/85">{match.name}</span>
      <span className="mt-1 block line-clamp-2 text-xs text-white/55">{match.snippet}</span>
      <span className="mt-1 block text-[10px] text-white/35">{match.bookingId ? "Rental conversation" : "General conversation"} · {emailDate(match.at)}</span>
    </button>)}
    {failed && <div role="status" className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-amber-100/80">
      <span>Couldn’t search message history.</span>
      <button type="button" className={chatStyles.inboxRecoveryButton} onClick={() => setReadAttempt(attempt => attempt + 1)}>Retry search</button>
    </div>}
    {!failed && history.status === "pending" && <p role="status" className="px-1 text-xs text-white/55">Searching message history…</p>}
    {history.canLoadMore && <button type="button" onClick={() => history.loadMore(30)} className="rounded-full border border-white/10 px-3 py-2 text-xs text-white/60">Show more matching messages</button>}
    {history.status === "success" && !history.canLoadMore && !matches.length && <p className="px-1 text-xs text-white/55">No website messages found.</p>}
  </section>;
}

type InboxAlert = FunctionReturnType<typeof api.adminNotifications.priorityUnread>[number];
type PendingRentalAlert = {id: Id<"admin_notifications">; ids: Id<"admin_notifications">[]; target: string; general: boolean};
type EmailAlertTarget = {threadId: string; messageId?: string};
type PendingEmailAlert = EmailAlertTarget & {id: Id<"admin_notifications">};

function InboxAttention({ token, pendingId, onOpen }: { token: string; pendingId?: string; onOpen: (alert: InboxAlert, ids: string[]) => void }) {
  const [readAttempt, setReadAttempt] = useState(0);
  const retryFocus = useRef<number | null>(null);
  const retryControl = useRef<HTMLButtonElement>(null);
  const emptyStatus = useRef<HTMLParagraphElement>(null);
  const alertList = useRef<HTMLDivElement>(null);
  const args = { token, ...(readAttempt ? { readAttempt } : {}) };
  const alertPages = usePaginatedQuery_experimental({ query: api.adminNotifications.unreadPage, args, initialNumItems: 30 });
  const priority = useOptionalConvexQuery(api.adminNotifications.priorityUnread, args);
  const identityFailures = useOptionalConvexQuery(api.restrictedIdentityAlerts.attention, args);
  const identityRechecks = useOptionalConvexQuery(api.restrictedIdentityAlerts.recheckAttention, args);
  const notifications = hideIdentityFailureDuplicates(
    [...new Map([...(priority.data ?? []), ...(alertPages.data ?? [])].map(alert => [alert._id, alert])).values()],
    identityFailures.data,
    identityRechecks.data,
  );
  // Routine replies use channel unread counts. Structured rental requests
  // have a decision to make and also belong in the review queue.
  const reviewNotifications = notifications.filter(isReviewQueueAlert);
  const alertCount = visibleAdminAlertCount(reviewNotifications);
  const canLoadOlder = alertPages.canLoadMore;
  const loadingOlder = alertPages.status === "pending" && alertPages.data !== undefined;
  const loadingQueue = alertPages.status === "pending" || priority.data === undefined || identityFailures.data === undefined || identityRechecks.data === undefined;
  const timedOut = useChatReadTimeout(loadingQueue ? JSON.stringify([token, readAttempt]) : null);
  const failed = timedOut || alertPages.status === "error" || priority.failed || identityFailures.failed || identityRechecks.failed;
  const retrying = readAttempt > 0 && loadingQueue && !failed;
  useEffect(() => {
    if (retryFocus.current !== readAttempt) return;
    if (!retrying) retryFocus.current = null;
    const active = document.activeElement;
    if (active !== document.body && active !== retryControl.current) return;
    const destination = failed || retrying
      ? retryControl.current
      : alertList.current?.querySelector<HTMLButtonElement>("button") ?? emptyStatus.current;
    destination?.focus();
  }, [readAttempt, failed, retrying, alertCount]);
  const recovery = (failed || retrying) && <div role="status" className="flex flex-wrap items-center justify-between gap-2 px-3 text-xs text-amber-100/80">
    <span>{retrying ? "Checking review items…" : "Some review items couldn’t load."}</span>
    <button ref={retryControl} type="button" aria-disabled={retrying} className={chatStyles.inboxRecoveryButton} onClick={event => {
      if (retrying) return;
      retryFocus.current = document.activeElement === event.currentTarget ? readAttempt + 1 : null;
      setReadAttempt(readAttempt + 1);
    }}>{retrying ? "Checking…" : "Retry review items"}</button>
  </div>;
  if (!alertCount && !canLoadOlder && !loadingOlder) {
    if (recovery) return recovery;
    if (loadingQueue) return <p role="status" className="rounded-2xl border border-white/10 bg-white/[.025] p-4 text-sm text-white/60">Loading current review items…</p>;
    return <p ref={emptyStatus} role="status" tabIndex={-1} className="rounded-2xl border border-emerald-200/15 bg-emerald-200/[.035] p-4 text-sm text-emerald-50/75">No current items need review.</p>;
  }
  return <div className={chatStyles.attentionPanel}>
    <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
      <h4 className="text-sm font-semibold text-white">Open items</h4>
      {alertCount > 0 && <span className="rounded-full border border-amber-200/15 bg-amber-200/[.08] px-2.5 py-1 text-[11px] font-medium text-amber-100">{alertCount} to review</span>}
    </div>
    <div ref={alertList} id="rental-attention-list" className={chatStyles.attentionList}>{recovery}{ADMIN_NOTIFICATION_CATEGORIES.map(category => {
      const groups = categoryAlertGroups(reviewNotifications, category);
      if (!groups.length) return null;
      return <section key={category} aria-label={category}><h3 className="px-3 pt-3 text-xs font-semibold text-white/65">{category} · {groups.length}</h3>{groups.map(({alert:n,ids}) => <button key={n._id} type="button" onClick={() => onOpen(n, ids)} aria-label={`${n.rentalControlTarget ? ownerRentalControlLabel(n.rentalControlTarget.action) : n.accountControlTarget ? "Open customer profile" : n.requestMessageId ? "Open request in chat" : "Open alert and mark as read"}: ${n.title}${n.renterName ? ` for ${n.renterName}` : ""}`} aria-busy={pendingId===n._id} className={chatStyles.attentionItem}>
      <span className="block text-xs font-medium text-white/85">{n.kind === "renter_message" && ids.length > 1 ? `${ids.length} new messages` : n.title}{n.renterName && ` · ${n.renterName}`}</span>
      {n.conversationSummary ? <span className="grid gap-1 break-words text-[11px] leading-relaxed text-white/65" data-testid="admin-inbox-attention-summary">
        <span><strong className="font-medium text-white/85">Renter</strong> · {n.conversationSummary.question}</span>
        <span><strong className="font-medium text-amber-100">Gaffer</strong> · {n.conversationSummary.answer}</span>
      </span> : <span className={`${chatStyles.attentionSummary} mt-2 block`} data-testid="admin-inbox-attention-summary">{n.kind === "renter_message" && ids.length > 1 ? "Open the conversation to review the latest messages." : n.body}</span>}
    </button>)}</section>;
    })}{canLoadOlder && <button type="button" className={chatStyles.attentionItem} onClick={() => alertPages.loadMore(30)}>Load older alerts</button>}{loadingOlder && !failed && <p role="status" className="px-3 py-2 text-xs text-white/55">Loading older alerts…</p>}</div>
  </div>;
}

type RentalInboxProps = {
  token: string;
  focusBookingId?: string | null;
  focusRequestMessageId?: string | null;
  focusAccountId?: string | null;
  focusEmailThreadId?: string | null;
  focusEmailMessageId?: string | null;
  focusEmailBookingId?: string | null;
  focusRevision?: number;
  initiallyOpenReviewQueue?: boolean;
  focusEmail?: string | null;
  focusEmailRevision?: number;
  onOpenAccountControl?: (target: {accountId:string; email:string; bookingId?:string; controlId:string}) => void;
  onOpenRentalControl?: (target: {bookingId:string; action:AdminAlertRentalAction}) => void;
};
type InboxChannel = "rentals" | "general" | "emails";

function standaloneEmailUnread(thread: { rentalConversation?: unknown; unreadOwner?: number }) {
  return thread.rentalConversation ? 0 : thread.unreadOwner ?? 0;
}

export function RentalInbox(props: RentalInboxProps) {
  return <ScopedRentalInbox key={props.token} {...props} />;
}

function ScopedRentalInbox({
  token,
  focusBookingId,
  focusRequestMessageId,
  focusAccountId,
  focusEmailThreadId,
  focusEmailMessageId,
  focusEmailBookingId,
  focusRevision = 0,
  initiallyOpenReviewQueue = false,
  focusEmail,
  focusEmailRevision = 0,
  onOpenAccountControl,
  onOpenRentalControl,
}: RentalInboxProps) {
  const controlRoot = useRef<HTMLDivElement>(null);
  const inboxRoot = useRef<HTMLElement>(null);
  const emailReplies = useEmailReplies();
  const [controlNotice, setControlNotice] = useState("");
  const [controlIntent, setControlIntent] = useState<{bookingId:string; selector:string | null; label:string; focusOnly?:boolean; extensionReviewTarget?:string; refundDraft?: AccountControl["refundDraft"]; additionDraft?: AccountControl["additionDraft"]; lateOfferDraft?: AccountControl["lateOfferDraft"]; removalDraft?: AccountControl["removalDraft"]; cancellationDraft?: AccountControl["cancellationDraft"]; returnDraft?: AccountControl["returnDraft"]} | null>(null);
  const [stage, setStage] = useState(focusAccountId ? "general" : "all"),
    [channelSearches, setChannelSearches] = useState<Record<InboxChannel, string>>({ rentals: "", general: "", emails: "" }),
    [selected, setSelected] = useState<string | null>(focusBookingId ?? focusAccountId ?? null);
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const [unmatchedRefundFocus, setUnmatchedRefundFocus] = useState<{refundId:string;paymentIntentId?:string}|null>(null);
  const [reviewQueueOpen, setReviewQueueOpen] = useState(initiallyOpenReviewQueue);
  const reviewQueueTrigger = useRef<HTMLButtonElement>(null);
  const reviewQueueDialog = useRef<HTMLDialogElement>(null);
  const readerFromReviewQueue = useRef(false);
  const conversationPane = useRef<HTMLDivElement>(null);
  const inboxSearch = useRef<HTMLInputElement>(null);
  const unreadEmailFilter = useRef<HTMLButtonElement>(null);
  const pendingEmailAddress = useRef<string | null>(null);
  const [rentalEmailTarget, setRentalEmailTarget] = useState<{ bookingId: string; email: string } | null>(null);
  const [forwardCopyStatus, setForwardCopyStatus] = useState("");
  const isEmailStage = stage === "emails";
  const isRentalStage = !isEmailStage && stage !== "general";
  const activeChannel = isRentalStage ? "rentals" : isEmailStage ? "emails" : "general";
  const search = channelSearches[activeChannel];
  const setChannelSearch = useCallback((channel: InboxChannel, value: string) => {
    setChannelSearches(previous => previous[channel] === value ? previous : { ...previous, [channel]: value });
  }, []);
  const [emailStatusAttempt, setEmailStatusAttempt] = useState(0);
  const emailStatusArgs = { token, ...(emailStatusAttempt ? { readAttempt: emailStatusAttempt } : {}) };
  const { data: emailInbox, failed: emailInboxFailed } = useOptionalConvexQuery(api.emailInbox.adminInbox, emailStatusArgs);
  const { data: gmailConnection, failed: gmailStatusFailed } = useOptionalConvexQuery(api.gmailConnection.status, isEmailStage ? emailStatusArgs : "skip");
  const emailStatusPending = isEmailStage && (emailInbox === undefined || gmailConnection === undefined) &&
    !emailInboxFailed && !gmailStatusFailed;
  const emailStatusTimedOut = useChatReadTimeout(emailStatusPending ? JSON.stringify([token, emailStatusAttempt]) : null);
  const emailStatusFailed = emailInboxFailed || gmailStatusFailed || emailStatusTimedOut;
  const emailStatusFocus = useRef<string | null>(null);
  const emailStatusNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isEmailStage || emailStatusFocus.current !== token) {
      emailStatusFocus.current = null;
      return;
    }
    if (emailStatusPending && !emailStatusTimedOut) return;
    emailStatusFocus.current = null;
    if (!emailStatusFailed && document.activeElement === document.body) {
      inboxSearch.current?.focus({ preventScroll: true });
    } else if (emailStatusFailed && document.activeElement === document.body) {
      emailStatusNotice.current?.querySelector("button")?.focus({ preventScroll: true });
    }
  }, [emailStatusFailed, emailStatusPending, emailStatusTimedOut, isEmailStage, token]);
  const gmailIssue = gmailConnection?.authorized && gmailConnection.connected && gmailConnection.inboundSyncConfigured && gmailConnection.lastSyncError
    ? gmailSyncIssue(gmailConnection.lastSyncError) : null;
  const gmailMailbox = gmailConnection?.authorized && gmailConnection.connected && gmailConnection.email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(gmailConnection.email)
    ? gmailConnection.email : undefined;
  const gmailInboxUrl = gmailMailbox ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(gmailMailbox)}#inbox` : undefined;
  const gmailLastCompletedAt = gmailConnection?.lastCompletedInboundSyncAt;
  const gmailCompletionTime = gmailLastCompletedAt && Number.isSafeInteger(gmailLastCompletedAt) && gmailLastCompletedAt > 0 && gmailLastCompletedAt <= Date.now()
    ? new Date(gmailLastCompletedAt) : undefined;
  const disconnectGmail = useAction(api.gmailConnection.disconnect);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailNotice, setGmailNotice] = useState("");
  const [gmailError, setGmailError] = useState("");
  const [gmailReadiness, setGmailReadiness] = useState<{ oauth: boolean; inboundReceiver: boolean } | null>(null);
  const [gmailReadinessFailure, setGmailReadinessFailure] = useState<"missing" | "unavailable" | null>(null);
  const [gmailReadinessAttempt, setGmailReadinessAttempt] = useState(0);
  const gmailOAuthReady = gmailReadiness?.oauth ?? null;
  const gmailInboundStatus = !gmailConnection?.authorized ? "Status unavailable"
    : !gmailConnection.connected ? "Gmail disconnected"
    : !gmailConnection.inboundSyncConfigured ? "Inbound sync off"
    : gmailIssue || gmailConnection.inboundHistoryGap ? "Sync needs attention"
    : gmailConnection.inboundBackfillRequired && !gmailConnection.historyRecoveryConfigured ? "Sync needs setup"
    : !gmailConnection.inboundWorkerConfigured ? "Sync needs setup"
    : !gmailReadiness ? "Checking setup…"
    : !gmailReadiness.inboundReceiver ? "Sync needs setup"
    : "Sync configured";
  useEffect(() => {
    setGmailReadiness(null);
    setGmailReadinessFailure(null);
    if (!isEmailStage || gmailConnection?.authorized !== true || gmailStatusFailed) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setGmailReadiness({ oauth: false, inboundReceiver: false });
      setGmailReadinessFailure("unavailable");
    }, GMAIL_READINESS_TIMEOUT_MS);
    void fetch("/api/admin/gmail/readiness", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
      signal: controller.signal,
    }).then(async response => {
      if (response.status === 404) {
        if (!controller.signal.aborted) {
          setGmailReadiness({ oauth: false, inboundReceiver: false });
          setGmailReadinessFailure("missing");
        }
        return;
      }
      const result = await response.json() as { ready?: unknown; inboundReceiverConfigured?: unknown } | null;
      if (!response.ok || typeof result?.ready !== "boolean") throw new Error("Gmail readiness is unavailable");
      if (controller.signal.aborted) return;
      setGmailReadiness({
        oauth: result.ready,
        inboundReceiver: result.inboundReceiverConfigured === true,
      });
    }).catch(() => {
      if (controller.signal.aborted) return;
      setGmailReadiness({ oauth: false, inboundReceiver: false });
      setGmailReadinessFailure("unavailable");
    }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [isEmailStage, gmailConnection?.authorized, gmailStatusFailed, gmailReadinessAttempt, token]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("gmail");
    if (!result) return;
    const messages: Record<string, string> = {
      connected: "Business Gmail connected. Check inbound sync in Business email settings.",
      "wrong-account": `Connect ${CONTACT_EMAIL} to continue.`,
      "consent-denied": "Google access was cancelled; Gmail was not connected.",
      "state-error": "The Google connection expired. Start the connection again.",
      "setup-error": "Gmail OAuth is not fully configured on the server.",
      "refresh-token-missing": "Google did not return an offline access grant. Reconnect and accept the requested access.",
      "token-error": "Google could not complete the authorization. Try connecting again.",
      "identity-error": "Google could not verify the account identity.",
      "gmail-profile-error": "Google authorized the account, but Gmail access could not be confirmed.",
      "gmail-sender-alias-check-error": "Couldn’t verify the info@ Gmail alias. Try connecting again.",
      "sender-alias-missing": "Add and verify info@dbcinemarentals.com under Gmail → Settings → Accounts → Send mail as, then reconnect.",
      "connection-error": "The Gmail connection could not be saved. Try again or contact support.",
    };
    if (result === "connected") { setGmailError(""); setGmailNotice(messages[result]); }
    else { setGmailNotice(""); setGmailError(messages[result] ?? "Gmail connection failed."); }
    params.delete("gmail");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);
  async function connectBusinessGmail() {
    setGmailBusy(true); setGmailError(""); setGmailNotice("");
    try {
      const response = await fetch("/api/admin/gmail/connect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
      const result = await response.json() as { authorizationUrl?: string; error?: string };
      if (!response.ok || !result.authorizationUrl) throw new Error(result.error || "Google connection could not be started.");
      window.location.assign(result.authorizationUrl);
    } catch (cause) {
      setGmailError(cause instanceof Error ? cause.message : "Google connection could not be started.");
      setGmailBusy(false);
    }
  }
  async function disconnectBusinessGmail() {
    setGmailBusy(true); setGmailError(""); setGmailNotice("");
    try {
      const result = await disconnectGmail({ token });
      setGmailNotice(result.revoked ? "Business Gmail disconnected." : "Business Gmail was removed from DB Cinema. Google revocation did not confirm; remove DB Cinema in your Google account security settings as well.");
    } catch (cause) {
      setGmailError(cause instanceof Error ? cause.message : "Gmail could not be disconnected.");
    } finally { setGmailBusy(false); }
  }
  const [historyTarget, setHistoryTarget] = useState<{ id: string; conversationId: string; revision: number } | null>(null);
  const [unreadEmailsOnly, setUnreadEmailsOnly] = useState(false);
  const openRenterConversation = useCallback((accountId: string, bookingId?: string, messageId?: string) => {
    setRentalEmailTarget(null);
    pendingEmailAddress.current = null;
    setHistoryTarget(previous => messageId ? { id: messageId, conversationId: bookingId ?? accountId, revision: (previous?.revision ?? 0) + 1 } : null);
    setChannelSearch(bookingId ? "rentals" : "general", "");
    setStage(bookingId ? "all" : "general");
    setSelectedEmail(null);
    setSelected(bookingId ?? accountId);
    setNavigationRevision(value => value + 1);
    window.history.replaceState(null, "", ownerConversationUrl(bookingId ? { bookingId } : { accountId }));
  }, [setChannelSearch]);
  const openRentalEmailThread = useCallback((email: string, bookingId: string) => {
    pendingEmailAddress.current = null;
    setUnreadEmailsOnly(false);
    setRentalEmailTarget({ bookingId, email: email.trim().toLowerCase() });
    setStage("emails");
    setChannelSearch("emails", "");
    setSelected(null);
    setSelectedEmail(null);
    window.history.replaceState(null, "", ownerConversationUrl({}));
  }, [setChannelSearch]);
  useEffect(() => {
    if (historyTarget && selected !== historyTarget.conversationId) setHistoryTarget(null);
  }, [historyTarget, selected]);
  const emailSearch = search.trim().toLowerCase();
  const exactEmailSearch = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailSearch);
  const [emailDirectoryAttempt, setEmailDirectoryAttempt] = useState(0);
  const emailPages = usePaginatedQuery_experimental({
    query: api.emailInbox.adminInboxPage,
    args: isEmailStage ? {
      token,
      ...(exactEmailSearch ? { email: emailSearch } : {}),
      ...(unreadEmailsOnly ? { unreadOnly: true } : {}),
      ...(emailDirectoryAttempt ? { readAttempt: emailDirectoryAttempt } : {}),
    } : "skip",
    initialNumItems: 50,
  });
  const emailDirectoryTimedOut = useChatReadTimeout(isEmailStage && emailPages.status === "pending"
    ? JSON.stringify([token, exactEmailSearch ? emailSearch : null, unreadEmailsOnly, emailDirectoryAttempt])
    : null);
  const emailDirectoryFailed = emailPages.status === "error" || emailDirectoryTimedOut;
  const emailDirectoryReady = emailPages.status === "success";
  const [rentalEmailReadAttempt, setRentalEmailReadAttempt] = useState(0);
  const rentalEmailLookupActive = isEmailStage && !!rentalEmailTarget;
  const waitingForRentalEmail = rentalEmailLookupActive && !selectedEmail;
  const { data: matchedRentalEmail, failed: rentalEmailQueryFailed } = useOptionalConvexQuery(
    api.emailInbox.adminRentalEmailThread,
    rentalEmailLookupActive && rentalEmailTarget ? { token, bookingId: rentalEmailTarget.bookingId as Id<"bookings">, email: rentalEmailTarget.email, ...(rentalEmailReadAttempt ? { readAttempt: rentalEmailReadAttempt } : {}) } : "skip",
  );
  const rentalEmailTimedOut = useChatReadTimeout(waitingForRentalEmail && matchedRentalEmail === undefined && !rentalEmailQueryFailed
    ? JSON.stringify([token, rentalEmailTarget, rentalEmailReadAttempt])
    : null);
  const rentalEmailLookupFailed = rentalEmailQueryFailed || rentalEmailTimedOut;
  const retryRentalEmail = () => setRentalEmailReadAttempt(attempt => attempt + 1);
  // The paginated query authorizes its own results. Mailbox health can fail
  // independently without blocking the directory or a directly linked thread.
  const emailDirectoryDenied = emailInbox?.authorized === false;
  const loadedEmails = emailDirectoryDenied ? [] : emailPages.data ?? [];
  const emailItems = matchedRentalEmail && !loadedEmails.some(thread => thread._id === matchedRentalEmail._id)
    ? [matchedRentalEmail, ...loadedEmails] : loadedEmails;
  useEffect(() => {
    if (waitingForRentalEmail && !rentalEmailLookupFailed && matchedRentalEmail) {
      const emailThreadId = String(matchedRentalEmail._id);
      setSelectedEmail(emailThreadId);
      window.history.replaceState(null, "", ownerConversationUrl({ emailThreadId }));
    }
  }, [matchedRentalEmail, waitingForRentalEmail, rentalEmailLookupFailed]);
  const emailUnread = emailInbox?.authorized
    ? emailInbox.items.reduce((count, thread) => count + standaloneEmailUnread(thread), 0)
    : 0;
  const historyTerm = !isEmailStage && search.trim().length >= 2 ? search.trim() : null;
  const [rentalDirectoryAttempt, setRentalDirectoryAttempt] = useState(0);
  const [supportDirectoryAttempt, setSupportDirectoryAttempt] = useState(0);
  const rentals = usePaginatedQuery_experimental({
    query: api.rentalChat.adminPage,
    args: isRentalStage ? { token, stage: stage === "all" ? undefined : stage, ...(rentalDirectoryAttempt ? { readAttempt: rentalDirectoryAttempt } : {}) } : "skip",
    initialNumItems: 50,
  });
  const support = usePaginatedQuery_experimental({
    query: api.rentalChat.generalOwnerPage,
    args: stage === "general" ? { token, ...(supportDirectoryAttempt ? { readAttempt: supportDirectoryAttempt } : {}) } : "skip",
    initialNumItems: 50,
  });
  const directory = isRentalStage ? rentals : support;
  const rows = directory.data ?? [];
  const directoryTimedOut = useChatReadTimeout(!isEmailStage && directory.status === "pending"
    ? JSON.stringify([token, stage, isRentalStage ? rentalDirectoryAttempt : supportDirectoryAttempt])
    : null);
  const directoryFailed = directory.status === "error" || directoryTimedOut;
  const retryDirectory = () => (isRentalStage ? setRentalDirectoryAttempt : setSupportDirectoryAttempt)(attempt => attempt + 1);
  const { data: counts } = useOptionalConvexQuery(api.rentalChat.unreadBreakdown, { token, admin: true });
  const unread = (counts?.rentals ?? 0) + (counts?.general ?? 0);
  const acknowledge = useMutation(api.adminNotifications.acknowledge);
  const markAlertRead = useCallback((args: Parameters<typeof acknowledge>[0]) =>
    withActionDeadline(acknowledge(args), "Alert acknowledgement timed out"), [acknowledge]);
  const [pendingAttention,setPendingAttention]=useState<PendingRentalAlert|null>(null);
  const [attentionError, setAttentionError] = useState<{ message: string; threadId?: string; conversationId?: string; retry?: PendingRentalAlert | PendingEmailAlert } | null>(null);
  const [pendingEmailAttention,setPendingEmailAttention]=useState<PendingEmailAlert|null>(null);
  const [emailAlertTarget,setEmailAlertTarget]=useState<EmailAlertTarget|null>(null);
  const [emailAlertTargetResult,setEmailAlertTargetResult]=useState<{target:EmailAlertTarget; ready:boolean}|null>(null);
  const [emailReaderRevision, setEmailReaderRevision] = useState(0);
  const onEmailAlertTargetReady = useCallback((target: EmailAlertTarget, ready: boolean) => {
    setEmailAlertTargetResult(previous => previous?.target === target && previous.ready === ready ? previous : {target, ready});
  }, []);
  useEffect(() => {
    if (!isEmailStage || emailAlertTarget?.threadId !== selectedEmail) setEmailAlertTarget(null);
  }, [emailAlertTarget, isEmailStage, selectedEmail]);
  useEffect(() => {
    if (!reviewQueueOpen) return;
    const dialog = reviewQueueDialog.current;
    if (!dialog) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!dialog.open) dialog.showModal();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
      if (readerFromReviewQueue.current) {
        readerFromReviewQueue.current = false;
        conversationPane.current?.focus({ preventScroll: true });
      } else if (previousFocus?.isConnected && previousFocus !== document.body) previousFocus.focus();
      else reviewQueueTrigger.current?.focus();
    };
  }, [reviewQueueOpen]);
  const [emailThreadReadAttempt, setEmailThreadReadAttempt] = useState(0);
  const retryEmailThread = () => setEmailThreadReadAttempt(attempt => attempt + 1);
  function focusConversationReader(opener: HTMLButtonElement, rowMayDisappear = false) {
    requestAnimationFrame(() => {
      if ((!rowMayDisappear && opener.getClientRects().length) || (document.activeElement !== opener && document.activeElement !== document.body)) return;
      conversationPane.current?.focus({ preventScroll: true });
    });
  }
  function returnToConversationList() {
    const emailId = selectedEmail;
    const conversationId = selected;
    pendingEmailAddress.current = null;
    setRentalEmailTarget(null);
    setSelected(null);
    setSelectedEmail(null);
    window.history.replaceState(null, "", ownerConversationUrl({}));
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const emailRow = emailId
        ? inboxRoot.current?.querySelector<HTMLButtonElement>(`[data-email-thread-id="${CSS.escape(emailId)}"]`)
        : null;
      const conversationRow = !isEmailStage && conversationId
        ? inboxRoot.current?.querySelector<HTMLButtonElement>(`[data-inbox-conversation-id="${CSS.escape(conversationId)}"]`)
        : null;
      const unreadTarget = isEmailStage && unreadEmailsOnly
        ? inboxRoot.current?.querySelector<HTMLButtonElement>("[data-email-thread-id]") ?? unreadEmailFilter.current
        : null;
      (emailRow ?? conversationRow ?? unreadTarget ?? inboxSearch.current)?.focus();
    });
  }
  const { data: emailAttention, failed: emailAttentionFailed } = useOptionalConvexQuery(api.emailInbox.adminThread,
    pendingEmailAttention && !pendingEmailAttention.messageId && selectedEmail === pendingEmailAttention.threadId && isEmailStage
      ? { token, threadId: pendingEmailAttention.threadId as Id<"email_threads">, ...(emailThreadReadAttempt ? { readAttempt: emailThreadReadAttempt } : {}) }
      : "skip");
  useEffect(() => {
    if (!pendingEmailAttention) return;
    const readiness = pendingEmailAttention.messageId && isEmailStage && selectedEmail === pendingEmailAttention.threadId
      ? emailAlertTargetResult?.target === pendingEmailAttention ? emailAlertTargetResult.ready ? "ready" : "unavailable" : "waiting"
      : emailAlertReadiness(pendingEmailAttention, isEmailStage, selectedEmail, emailAttention);
    if (readiness === "waiting" && !emailAttentionFailed) return;
    if (readiness === "cancelled") { setPendingEmailAttention(null); return; }
    if (readiness === "unavailable" || emailAttentionFailed) {
      setAttentionError({ message: pendingEmailAttention.messageId ? "The email from this alert is unavailable. The notification remains unread." : "This email conversation is unavailable. The notification remains unread.", threadId: pendingEmailAttention.threadId });
      if (readiness === "unavailable") setPendingEmailAttention(null);
      return;
    }
    let current = true;
    void markAlertRead({ token, id: pendingEmailAttention.id }).then(() => {
      if (current) {
        setPendingEmailAttention(null);
        setAttentionError(previous => previous?.threadId === pendingEmailAttention.threadId ? null : previous);
      }
    }).catch(() => { if(current){setAttentionError({ message: "The notification could not be marked read.", threadId: pendingEmailAttention.threadId, retry: pendingEmailAttention });setPendingEmailAttention(null);} });
    return () => { current=false; };
  }, [pendingEmailAttention,emailAttention,emailAttentionFailed,emailAlertTargetResult,isEmailStage,selectedEmail,markAlertRead,token]);
  const [navigationRevision,setNavigationRevision]=useState(0);
  const [ping, setPing] = useState(false);
  const previous = useRef<number | null>(null);
  const audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    setPing(localStorage.getItem("dbc_chat_pings") === "true");
  }, []);
  useEffect(() => {
    setHistoryTarget(previous => focusBookingId && focusRequestMessageId
      ? { id: focusRequestMessageId, conversationId: focusBookingId, revision: (previous?.revision ?? 0) + 1 } : null);
    if (focusEmailThreadId) {
      setRentalEmailTarget(null);
      pendingEmailAddress.current = null;
      setPendingEmailAttention(null);
      setAttentionError(null);
      setEmailAlertTarget(focusEmailMessageId ? {threadId:focusEmailThreadId,messageId:focusEmailMessageId} : null);
      setEmailAlertTargetResult(null);
      setSelected(null); setSelectedEmail(focusEmailThreadId); setStage("emails"); setChannelSearch("emails", "");
    } else if (focusBookingId) {
      setRentalEmailTarget(null);
      pendingEmailAddress.current = null;
      setSelected(focusBookingId);
      setSelectedEmail(null);
      setStage("all");
      setChannelSearch("rentals", "");
    } else if (focusAccountId) {
      setRentalEmailTarget(null);
      pendingEmailAddress.current = null;
      setSelected(focusAccountId);
      setSelectedEmail(null);
      setStage("general");
      setChannelSearch("general", "");
    }
  }, [focusBookingId, focusRequestMessageId, focusAccountId, focusEmailThreadId, focusEmailMessageId, focusRevision, setChannelSearch]);
  useEffect(() => {
    if (focusEmailRevision < 1) return;
    const address = focusEmail?.trim() ?? "";
    if (address && focusEmailBookingId) {
      openRentalEmailThread(address, focusEmailBookingId);
      return;
    }
    pendingEmailAddress.current = address.toLowerCase() || null;
    setUnreadEmailsOnly(false);
    setRentalEmailTarget(null);
    setStage("emails");
    setChannelSearch("emails", address);
    setSelected(null);
    setSelectedEmail(null);
    window.history.replaceState(null, "", ownerConversationUrl({}));
  }, [focusEmail, focusEmailBookingId, focusEmailRevision, openRentalEmailThread, setChannelSearch]);
  useEffect(() => {
    const address = pendingEmailAddress.current;
    if (!isEmailStage || !address || selectedEmail || emailSearch !== address || !emailDirectoryReady) return;
    const matches = emailItems.filter(thread => thread.email.trim().toLowerCase() === address);
    pendingEmailAddress.current = null;
    if (matches.length !== 1 || emailPages.canLoadMore) return;
    const [match] = matches;
    setSelectedEmail(String(match._id));
    window.history.replaceState(null, "", ownerConversationUrl({ emailThreadId: String(match._id) }));
  }, [emailItems, emailDirectoryReady, emailPages.canLoadMore, emailSearch, isEmailStage, selectedEmail, focusEmail, focusEmailRevision]);
  useEffect(() => {
    if (!ping) return;
    const unlock = () => {
      audio.current ??= new AudioContext();
      void audio.current.resume();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [ping]);

  useEffect(() => {
    if (
      previous.current !== null &&
      unread > previous.current &&
      ping &&
      audio.current
    ) {
      const oscillator = audio.current.createOscillator(),
        gain = audio.current.createGain();
      oscillator.connect(gain);
      gain.connect(audio.current.destination);
      oscillator.frequency.value = 720;
      gain.gain.setValueAtTime(0.06, audio.current.currentTime);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        audio.current.currentTime + 0.2,
      );
      oscillator.start();
      oscillator.stop(audio.current.currentTime + 0.2);
    }
    previous.current = unread;
  }, [unread, ping]);
  const [retryingConversation, retryConversation] = useInboxReadRetry(selected);
  const { data: direct, failed: rentalReadFailed } = useOptionalConvexQuery(
    api.rentalChat.getConversation,
    selected && isRentalStage && !retryingConversation
      ? { token, bookingId: selected, admin: true }
      : "skip",
  );
  const { data: generalDirect, failed: supportReadFailed } = useOptionalConvexQuery(api.rentalChat.getGeneralConversation,
    selected && stage === "general" && !retryingConversation ? { token, accountId: selected as Id<"accounts"> } : "skip");
  const selectedConversation = stage === "general" ? generalDirect : direct;
  const selectedConversationFailed = stage === "general" ? supportReadFailed : rentalReadFailed;
  const conversationRetryButton = useRef<HTMLButtonElement>(null);
  const conversationRetryFocus = useRef<string | null>(null);
  const conversationRetryScope = selected && !isEmailStage ? JSON.stringify([activeChannel, selected]) : null;
  const conversationRetryPending = !!conversationRetryScope &&
    conversationRetryFocus.current === conversationRetryScope &&
    selectedConversation === undefined && !selectedConversationFailed;
  useEffect(() => {
    if (!conversationRetryScope || conversationRetryFocus.current !== conversationRetryScope) {
      conversationRetryFocus.current = null;
      return;
    }
    if (conversationRetryPending) return;
    conversationRetryFocus.current = null;
    if (document.activeElement !== document.body && document.activeElement !== conversationRetryButton.current) return;
    if (selectedConversationFailed) conversationRetryButton.current?.focus({ preventScroll: true });
    else conversationPane.current?.focus({ preventScroll: true });
  }, [conversationRetryScope, conversationRetryPending, selectedConversationFailed]);
  useEffect(()=>{
    if(!pendingAttention)return;
    if(selected!==pendingAttention.target || (stage==="general")!==pendingAttention.general){setPendingAttention(null);return;}
    if (selectedConversationFailed || selectedConversation === null) {
      setAttentionError({ message: "This conversation is unavailable. The notification remains unread.", conversationId: pendingAttention.target });
      if (selectedConversation === null) setPendingAttention(null);
      return;
    }
    if(selectedConversation?._id!==pendingAttention.target)return;
    let current=true;
    const { id, ids } = pendingAttention;
    // Keep a very large loaded group retryable by leaving later IDs in the queue.
    void markAlertRead({ token, id, relatedIds: ids.filter(alertId => alertId !== id).slice(0, 300) }).then(()=>{
      if (current) {
        setPendingAttention(null);
        setAttentionError(previous => previous?.conversationId === pendingAttention.target ? null : previous);
      }
    }).catch(()=>{
      if(current){setAttentionError({ message: "The notification could not be marked read.", conversationId: pendingAttention.target, retry: pendingAttention });setPendingAttention(null);}
    });
    return()=>{current=false;};
  },[pendingAttention,selected,stage,selectedConversation?._id,selectedConversation===null,selectedConversationFailed,markAlertRead,token]);
  const visible = rows
    .filter(
      (r) =>
        (!isEmailStage && (stage === "all" ||
          stage === "general" ||
          (stage === "unread" && r.unreadOwner > 0) ||
          r.status === stage)) &&
        (!search.trim() ||
          `${r.guestEmail ?? ""} ${r.name ?? ""} ${r.items.map((li: any) => li.title).join(" ")} ${r.lastMessage ?? ""}`
            .toLowerCase()
            .includes(search.trim().toLowerCase())),
    )
    .sort(
      (a, b) =>
        Number(b.unreadOwner > 0) - Number(a.unreadOwner > 0) ||
        b.updatedAt - a.updatedAt,
    );
  const visibleEmails = emailItems
    .filter((thread) => {
      if (!emailSearch) return true;
      if (exactEmailSearch) return thread.email.trim().toLowerCase() === emailSearch;
      return `${thread.email} ${thread.name ?? ""} ${thread.subject} ${thread.lastText} ${thread.rentalReference ?? ""}`.toLowerCase().includes(emailSearch);
    })
    .filter(thread => !unreadEmailsOnly || thread._id === selectedEmail || standaloneEmailUnread(thread) > 0)
    .sort((a, b) => Number(standaloneEmailUnread(b) > 0) - Number(standaloneEmailUnread(a) > 0) || b.updatedAt - a.updatedAt);
  const focus = selected && !selectedConversationFailed && String(selectedConversation?._id ?? "") === selected ? selectedConversation : null;
  const focusedAccountEmail = focus && (("verifiedRenterEmail" in focus ? focus.verifiedRenterEmail?.trim() : null) || focus.guestEmail?.trim());
  const documentsControl = accountControls.find(control => control.id === "documents");
  useEffect(() => {setControlIntent(null); setControlNotice("");}, [selected, stage]);
  useEffect(() => {
    if (!controlIntent || !focus || focus.status === "support" || String(focus._id) !== controlIntent.bookingId) return;
    const root = controlRoot.current;
    if (!root) return;
    let finished = false;
    let openingDrawer = false;
    const open = () => {
      if (finished) return;
      const target = findRentalControlTarget(root, controlIntent.selector ?? "inbox-manage-rental", controlIntent.extensionReviewTarget);
      if (!target) return;
      const hiddenTools = target.closest<HTMLElement>('[aria-label="Rental management controls"][aria-hidden="true"]');
      if (hiddenTools) {
        const opener = root.querySelector<HTMLButtonElement>(`[aria-controls="${hiddenTools.id}"]`);
        if (opener && !openingDrawer) {
          openingDrawer = true;
          opener.click();
        }
        return;
      }
      if (!controlIntent.selector) {
        if (!(target instanceof HTMLDetailsElement)) return;
        finished = true;
        target.open = true;
        target.scrollIntoView({block:"center", behavior:"auto"});
        setControlIntent(null);
        return;
      }
      const button = target;
      const activeControl = button.closest<HTMLElement>('[data-testid="owner-rental-tools"]')?.dataset.activeControl;
      if (activeControl && controlIntent.selector.startsWith("rental-action-") && activeControl !== controlIntent.selector) {
        finished = true;
        setControlNotice("Finish or close the current rental form first.");
        setControlIntent(null);
        return;
      }
      if (button instanceof HTMLButtonElement && button.disabled) {
        if (button.getAttribute("aria-busy") === "true") return;
        finished = true;
        setControlNotice(unavailableRentalControlMessage(root, button, controlIntent.label));
        setControlIntent(null);
        return;
      }
      finished = true;
      for (let group = button.closest("details"); group && root.contains(group); group = group.parentElement?.closest("details") ?? null) group.open = true;
      if (controlIntent.additionDraft) {
        if (!openRentalAdditionDraft(button, controlIntent.additionDraft)) setControlNotice("Close the current equipment form before preparing another.");
      }
      else if (controlIntent.lateOfferDraft) {
        if (!openRentalLateOfferDraft(button, controlIntent.lateOfferDraft)) setControlNotice("Close the current late offer before preparing another.");
      }
      else if (controlIntent.removalDraft) {
        if (!openRentalRemovalDraft(button, controlIntent.removalDraft)) setControlNotice("Open the equipment change form to review this item.");
      }
      else if (controlIntent.focusOnly) {
        if (target instanceof HTMLDetailsElement) target.open = true;
        const focusTarget = button instanceof HTMLDetailsElement ? button.querySelector<HTMLElement>("summary") ?? button : button;
        focusOpenedRentalControl(focusTarget, root);
      }
      else if (controlIntent.refundDraft) {
        if (!openRentalRefundDraft(button, controlIntent.refundDraft)) setControlNotice("Close the current refund form before preparing another draft.");
      }
      else if (controlIntent.cancellationDraft) {
        if (!openRentalCancellationDraft(button, controlIntent.cancellationDraft)) setControlNotice("Close the current cancellation form before preparing another.");
      }
      else if (controlIntent.returnDraft) {
        if (!openRentalReturnDraft(button, controlIntent.returnDraft)) setControlNotice("Close the current return form before preparing another inspection.");
      }
      else if (button.getAttribute("aria-expanded") !== "true") button.click();
      button.scrollIntoView({block:"center", behavior:"auto"});
      setControlIntent(null);
    };
    const observer = new MutationObserver(open);
    observer.observe(root, {childList:true, subtree:true, attributes:true, attributeFilter:["disabled", "aria-busy", "aria-hidden", "data-extension-review-target"]});
    open();
    const timer = window.setTimeout(() => {if (!finished) {setControlNotice(`“${controlIntent.label}” is unavailable for this rental. Check its status and open requests.`); setControlIntent(null);}}, 5000);
    return () => {observer.disconnect(); window.clearTimeout(timer);};
  }, [controlIntent, focus?._id, focus?.status]);
  const [equipmentEnquiry, setEquipmentEnquiry] = useState<{bookingId: string; messageId: string; sequence: number; replacement?: boolean} | null>(null);
  useEffect(() => setEquipmentEnquiry(null), [focus?._id, token]);
  function openInboxControl(control: AccountControl) {
    setControlNotice("");
    setControlIntent(null);
    if (!focus) return;
    if (control.section === "rentals" && control.view === "actions") {
      if (focus.status === "support") {setControlNotice("Select a rental conversation first."); return;}
      setControlIntent({bookingId:String(focus._id), selector:control.selector ?? null, label:control.label, focusOnly:control.focusOnly, extensionReviewTarget:control.extensionReviewTarget, refundDraft:control.refundDraft, additionDraft:control.additionDraft, lateOfferDraft:control.lateOfferDraft, removalDraft:control.removalDraft, cancellationDraft:control.cancellationDraft, returnDraft:control.returnDraft});
      return;
    }
    if (!focus.accountId || !focusedAccountEmail || !onOpenAccountControl) {setControlNotice("A linked customer account is required for this control."); return;}
    onOpenAccountControl({accountId:String(focus.accountId), email:focusedAccountEmail, bookingId:focus.status === "support" ? undefined : String(focus._id), controlId:control.id});
  }
  const selectedAny = isEmailStage ? !!selectedEmail || !!rentalEmailTarget : !!selected;
  useChatVisualViewport(inboxRoot, selectedAny, stage);
  const matchesAttentionError = attentionError && (isEmailStage
    ? !!selectedEmail && attentionError.threadId === selectedEmail
    : !!selected && attentionError.conversationId === selected);
  const alertRetry = matchesAttentionError ? attentionError?.retry : undefined;
  const unavailableEmailLink = isEmailStage && emailAlertTarget?.threadId === selectedEmail &&
    emailAlertTargetResult?.target === emailAlertTarget && !emailAlertTargetResult.ready && !matchesAttentionError;
  const alertOpenMessage = matchesAttentionError ? attentionError.message : unavailableEmailLink ? "The linked email is unavailable in this conversation." : null;
  function openLatestEmails(threadId: string) {
    setPendingEmailAttention(null);
    setAttentionError(previous => previous?.threadId ? null : previous);
    if (emailAlertTarget?.threadId === threadId) setEmailReaderRevision(value => value + 1);
    setEmailAlertTarget(null);
    setEmailAlertTargetResult(null);
    setSelectedEmail(threadId);
    window.history.replaceState(null, "", ownerConversationUrl({ emailThreadId: threadId }));
  }
  function leaveUnavailableEmailSource() {
    if (!selectedEmail) return;
    openLatestEmails(selectedEmail);
    conversationPane.current?.focus({ preventScroll: true });
  }
  function retryAlertAcknowledgement(retry: PendingRentalAlert | PendingEmailAlert) {
    setAttentionError(null);
    if ("threadId" in retry) setPendingEmailAttention(retry);
    else setPendingAttention(retry);
  }
  function openMatchedAccountChat(accountId: string) {
    openRenterConversation(accountId);
  }
  function openAlert(alert: InboxAlert, ids: string[]) {
    setAttentionError(null);
    if (alert.rentalControlTarget && onOpenRentalControl) {
      setReviewQueueOpen(false);
      onOpenRentalControl(alert.rentalControlTarget);
      return;
    }
    if (alert.accountControlTarget && onOpenAccountControl) {
      setReviewQueueOpen(false);
      onOpenAccountControl(alert.accountControlTarget);
      return;
    }
    if (alert.emailThreadId) {
      readerFromReviewQueue.current = true;
      setReviewQueueOpen(false);
      setRentalEmailTarget(null);
      setChannelSearch("emails", "");
      setStage("emails");
      setSelected(null);
      setSelectedEmail(alert.emailThreadId);
      const target = { id: alert._id, threadId: alert.emailThreadId, messageId: emailAlertMessageId(alert) };
      setEmailAlertTarget(target.messageId ? target : null);
      setEmailAlertTargetResult(null);
      setPendingEmailAttention(target);
      window.history.replaceState(null, "", ownerConversationUrl({ emailThreadId: alert.emailThreadId, emailMessageId: target.messageId }));
      return;
    }
    const target = alert.bookingId ?? alert.accountId;
    if (!target) {
      const unmatchedRefund = unmatchedRefundAlertTarget(alert);
      if (unmatchedRefund) {
        setUnmatchedRefundFocus(unmatchedRefund);
        void markAlertRead({ token, id: alert._id }).catch(() => setAttentionError({ message: "The refund alert could not be marked read. Please retry." }));
        return;
      }
      void markAlertRead({ token, id: alert._id }).catch(() => setAttentionError({ message: "The notification could not be marked read. Please retry." }));
      return;
    }
    readerFromReviewQueue.current = true;
    setReviewQueueOpen(false);
    openRenterConversation(alert.accountId ?? "", alert.bookingId, alert.requestMessageId);
    setPendingAttention({ id: alert._id, ids: ids as Id<"admin_notifications">[], target, general: !alert.bookingId });
  }
  return (
    <section ref={inboxRoot} id="messages" className={chatStyles.inboxScreen} data-stage={isEmailStage ? "emails" : isRentalStage ? "rentals" : "support"} data-conversation-open={selectedAny}>
      <div className={chatStyles.inboxOverview}>
      <div className={chatStyles.inboxHeading}>
        <div>
          <h2 className="font-display text-xl font-semibold text-white">
            Inbox
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <button
          aria-label={ping ? "Turn chat sound off" : "Turn chat sound on"}
          aria-pressed={ping}
          title={ping ? "Mute new chat sound" : "Turn on new chat sound"}
          onClick={() => {
            const enabled = !ping;
            setPing(enabled);
            localStorage.setItem("dbc_chat_pings", String(enabled));
            if (enabled) {
              audio.current ??= new AudioContext();
              void audio.current.resume();
            }
          }}
          className={`grid size-9 place-items-center rounded-full border ${ping ? "border-accent-400/30 text-accent-300" : "border-white/10 text-white/55"}`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="size-4">
            <path d="M4 10v4h3l5 4V6l-5 4H4Z" />
            {ping ? <><path d="M16 9a5 5 0 0 1 0 6" /><path d="M18.5 6.5a8.5 8.5 0 0 1 0 11" /></> : <path d="m16 9 5 6m0-6-5 6" />}
          </svg>
        </button>
        </div>
      </div>
      <div className={chatStyles.inboxAuxiliary} aria-label="Inbox notices and checks" role="region" data-testid="admin-inbox-auxiliary">
        <button
          ref={reviewQueueTrigger}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={reviewQueueOpen}
          aria-label={attentionError || gmailIssue ? "Open review queue; action needed" : "Open review queue"}
          onClick={() => setReviewQueueOpen(true)}
          className="inline-flex min-h-9 items-center gap-2 rounded-full border border-white/15 bg-white/[.035] px-3 text-xs font-medium text-white/75 transition hover:border-[#d7b49b]/50 hover:bg-[#d7b49b]/10 hover:text-[#f3dcc3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e0b37e]"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="size-4 text-[#d7b49b]"><path d="M5 8h14M5 12h9M5 16h6"/><circle cx="18" cy="16" r="3"/></svg>
          Review queue
          {(attentionError || gmailIssue) && <span className="rounded-full bg-amber-200/15 px-2 py-0.5 text-[10px] text-amber-100">Action needed</span>}
        </button>
        {reviewQueueOpen && <dialog
            ref={reviewQueueDialog}
            aria-labelledby="admin-review-queue-title"
            data-testid="admin-review-queue-dialog"
            className="m-auto max-h-[min(90dvh,850px)] w-[calc(100%-1rem)] max-w-5xl min-w-0 flex-col overflow-hidden rounded-3xl border border-white/15 bg-[radial-gradient(ellipse_at_90%_0%,#b9816020,transparent_42%),linear-gradient(145deg,#202221,#131515)] shadow-[0_30px_90px_#000c,inset_0_1px_#ffffff12] outline-none open:flex backdrop:bg-[#080909]/80 backdrop:backdrop-blur-md sm:w-[calc(100%-2.5rem)]"
            onCancel={event => { event.preventDefault(); setReviewQueueOpen(false); }}
            onClick={event => {
              if (event.target !== event.currentTarget) return;
              const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
              if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) setReviewQueueOpen(false);
            }}
          >
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 px-4 py-4 sm:px-6">
              <div className="min-w-0">
                <h3 id="admin-review-queue-title" className="text-lg font-semibold text-white sm:text-xl">Review queue</h3>
                <p className="mt-1 text-xs leading-5 text-white/55">Current items that need a team action.</p>
              </div>
              <button type="button" aria-label="Close review queue" onClick={() => setReviewQueueOpen(false)} className="grid size-11 shrink-0 appearance-none place-items-center rounded-xl border border-white/12 bg-white/[.04] text-xl leading-none text-white/70 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#e0b37e]">×</button>
            </header>
            <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto overscroll-contain p-3 sm:grid-cols-2 sm:p-5">
        <AuxiliaryInboxBoundary key={`identity:${token}`} label="Identity checks">
          <RestrictedIdentityAlertFailures token={token} onOpen={bookingId => { readerFromReviewQueue.current = true; setReviewQueueOpen(false); setChannelSearch("rentals", ""); setStage("all"); setSelected(bookingId); setSelectedEmail(null); setNavigationRevision(value => value + 1); window.history.replaceState(null, "", ownerConversationUrl({ bookingId })); }} />
        </AuxiliaryInboxBoundary>
        <AuxiliaryInboxBoundary key={`refunds:${token}`} label="Refund checks">
          <OrphanPriceRefunds token={token} focus={unmatchedRefundFocus} />
        </AuxiliaryInboxBoundary>
        <div className="sm:col-span-2">
          <AuxiliaryInboxBoundary key={`alerts:${token}`} label="Inbox alerts">
            <InboxAttention token={token} pendingId={pendingAttention?.id} onOpen={openAlert} />
          </AuxiliaryInboxBoundary>
        </div>
      {attentionError && <p role="alert" className="rounded-xl border border-rose-200/20 bg-rose-300/[.06] p-3 text-xs leading-5 text-rose-100 sm:col-span-2">{attentionError.message}</p>}
          {isEmailStage && gmailIssue && <div role="alert" className="grid min-w-0 gap-3 rounded-2xl border border-amber-200/20 bg-amber-200/[.05] p-3 sm:col-span-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-amber-100">{gmailIssue.title}</p>
              <p className="mt-1 text-[11px] leading-5 text-white/65">{gmailIssue.detail}</p>
              {gmailCompletionTime && <p className="mt-1 text-[11px] text-white/55">Last completed inbox sync · <time data-testid="gmail-sync-completed-at" dateTime={gmailCompletionTime.toISOString()}>{emailDate(gmailLastCompletedAt)}</time></p>}
            </div>
            {(gmailInboxUrl || gmailIssue.reconnect) && <div className="flex flex-wrap items-center gap-2">
              {gmailInboxUrl && <a data-testid="gmail-sync-open-inbox" href={gmailInboxUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-white/15 px-3 text-[11px] font-medium text-white/85 hover:bg-white/[0.06]">Open Gmail inbox</a>}
              {gmailIssue.reconnect && <button type="button" data-testid="gmail-reconnect-button" disabled={gmailBusy || gmailOAuthReady !== true} onClick={() => void connectBusinessGmail()} className="min-h-11 rounded-lg border border-[#d7b49b]/30 bg-[#d7b49b]/10 px-3 text-[11px] font-semibold text-[#f0cba9] disabled:cursor-not-allowed disabled:opacity-40">{gmailBusy ? "Working…" : "Reconnect Gmail"}</button>}
            </div>}
          </div>}
          {isEmailStage && (emailInbox?.authorized || gmailConnection?.authorized) && <details aria-label="Email routing status" className="group/email-settings min-w-0 rounded-2xl border border-white/12 bg-gradient-to-br from-white/[0.055] to-white/[0.018] p-3 sm:col-span-2">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-white/80">
              <span className="inline-flex min-w-0 items-center gap-2">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className="size-4 shrink-0 text-[#d7b49b]"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m5 7 7 6 7-6" strokeLinecap="round" strokeLinejoin="round"/></svg>
                Business email settings
              </span>
              <span className="inline-flex shrink-0 items-center gap-1">
                <span className={`max-w-28 rounded-full px-2 py-1 text-right text-[10px] ${gmailInboundStatus === "Sync configured" ? "bg-emerald-300/10 text-emerald-100" : "bg-amber-300/10 text-amber-100"}`}>{gmailInboundStatus}</span>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className="size-3.5 text-[#d7b49b] transition-transform group-open/email-settings:rotate-180 motion-reduce:transition-none"><path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </span>
            </summary>
            <section aria-label="Gmail connection" data-testid="email-mailbox-connection" className="mt-3 min-w-0 rounded-xl border border-white/10 bg-black/15 p-3">
              <p className="text-xs font-medium text-white/85">Gmail mailbox</p>
              <p className="mt-1 break-all text-[11px] text-white/50">{gmailConnection?.connected ? gmailConnection.email : gmailConnection?.authorized ? "Gmail is disconnected." : "Gmail connection status is unavailable."}</p>
              {gmailConnection?.connected && <p className={`mt-2 text-[11px] ${gmailConnection.senderAliasVerified ? "text-emerald-100/75" : "text-amber-100"}`}>{gmailConnection.senderAliasVerified ? "Gmail alias verified for info@dbcinemarentals.com" : "Reconnect Gmail after verifying the info@ send-as alias."}</p>}
              {gmailConnection?.connected && <p data-testid="gmail-send-readiness" className={`mt-1 text-[11px] ${gmailConnection.gmailSendReady ? "text-emerald-100/75" : "text-amber-100"}`}>
                {gmailConnection.gmailSendReady ? "Gmail sending configured"
                  : gmailConnection.outboundConfigured === false ? "Gmail sending is off"
                  : gmailConnection.outboundConfigured ? "Gmail sending needs setup" : "Gmail sending status unavailable"}
              </p>}
              {gmailConnection?.authorized && <div className="mt-2 flex flex-wrap items-center gap-2">
                {!gmailIssue && gmailInboxUrl && (!gmailConnection.inboundSyncConfigured || gmailInboundStatus === "Sync needs setup") && <a href={gmailInboxUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center rounded-lg border border-white/15 px-3 text-[11px] font-medium text-white/75 hover:bg-white/[0.06]">Open Gmail inbox</a>}
                {!gmailIssue?.reconnect && <button type="button" data-testid="gmail-connect-button" disabled={gmailBusy || gmailOAuthReady !== true} onClick={() => void connectBusinessGmail()} className="rounded-lg border border-[#d7b49b]/30 bg-[#d7b49b]/10 px-3 py-2 text-[11px] font-semibold text-[#f0cba9] disabled:cursor-not-allowed disabled:opacity-40">{gmailBusy ? "Working…" : gmailOAuthReady === null ? "Checking setup…" : gmailConnection.connected ? "Reconnect Gmail" : "Connect Gmail"}</button>}
                {gmailIssue?.reconnect && <span className="text-[11px] text-amber-100/70">Use the reconnect action above.</span>}
                {gmailConnection.connected && <button type="button" disabled={gmailBusy} onClick={() => void disconnectBusinessGmail()} className="rounded-lg border border-white/10 px-3 py-2 text-[11px] text-white/65 disabled:opacity-40">Disconnect Gmail</button>}
              </div>}
              {gmailConnection?.authorized && gmailOAuthReady === null && <p className="mt-2 text-[11px] text-white/45">Checking server setup…</p>}
              {gmailConnection?.authorized && gmailOAuthReady === false && <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-amber-100/75">
                <p role="status">{gmailReadinessFailure === "missing" ? "This site version is missing the Gmail setup check." : gmailReadinessFailure ? "Couldn’t check Gmail setup." : "Gmail setup is incomplete."}</p>
                {gmailReadinessFailure !== "missing" && <button type="button" className="min-h-11 underline underline-offset-2" onClick={() => setGmailReadinessAttempt(attempt => attempt + 1)}>Retry setup check</button>}
              </div>}
              {gmailConnection?.authorized && !gmailConnection.inboundSyncConfigured && <p role="status" className="mt-2 break-words text-[11px] leading-5 text-amber-100">Incoming Gmail sync is off. New messages stay in Gmail.</p>}
              {gmailConnection?.connected && gmailConnection.inboundSyncConfigured && gmailConnection.inboundBackfillRequired && !gmailConnection.historyRecoveryConfigured && <p role="status" className="mt-2 text-[11px] leading-5 text-amber-100">Existing Gmail messages need a history import. Enable the inbox history recovery worker before syncing.</p>}
              {gmailConnection?.connected && gmailConnection.inboundHistoryGap && <p role="status" className="mt-2 text-[11px] leading-5 text-amber-100">Some Gmail messages could not be recovered. Check Gmail and the email review queue for missing conversations.</p>}
              {gmailConnection?.connected && gmailConnection.inboundSyncConfigured && !gmailConnection.lastSyncError && gmailInboundStatus === "Sync needs setup" && <p role="status" className="mt-2 text-[11px] leading-5 text-amber-100">Check Gmail inbound settings on the website and its sync worker. New email stays in Gmail while this inbox is unavailable.</p>}
            </section>
            {emailInbox?.authorized && <section aria-label="Outgoing email" className="mt-3 rounded-xl border border-white/10 bg-black/15 px-3 py-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-xs font-medium text-white/85">Outgoing email</p>
                {emailInbox.outboundTransport && <span className="text-[11px] text-white/65">{emailInbox.outboundTransport === "gmail" ? "Gmail" : "Resend"}</span>}
              </div>
              {emailInbox.outboundSenderAddress && <p className="mt-1 break-all text-[11px] text-white/70">{emailInbox.outboundSenderAddress}</p>}
              <p className="mt-1 text-[11px] text-white/55">{emailInbox.replyConfigured ? "Per-thread reply routing is configured. Live delivery still needs a test." : emailInbox.replySetupStatus === "missing_business_sender" ? "Business sender needs setup." : "Gaffer reply route needs setup."}</p>
            </section>}
            {emailInbox?.inboundForwardingAddress ? <div className="mt-3 border-t border-white/[0.07] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-white/75">Renter replies to Gaffer</p>
                <span className="rounded-full bg-amber-300/10 px-2 py-1 text-[10px] text-amber-100">Test needed</span>
              </div>
              <p className="mt-1 text-[10px] leading-4 text-white/45">Forward replies from {CONTACT_EMAIL} here so Gaffer can continue the same email conversation.</p>
              <div className="mt-1 flex min-w-0 items-start gap-1.5">
                <code className="min-w-0 flex-1 select-all break-all rounded-lg bg-black/20 px-2 py-1.5 text-[10px] leading-4 text-sky-100">{emailInbox.inboundForwardingAddress}</code>
                <button type="button" onClick={async () => {
                  try { await navigator.clipboard.writeText(emailInbox.inboundForwardingAddress!); setForwardCopyStatus("Copied"); }
                  catch { setForwardCopyStatus("Copy manually"); }
                }} className="shrink-0 rounded-lg border border-white/10 px-2 py-1.5 text-[10px] text-white/65 hover:bg-white/[0.06]"><span aria-live="polite">{forwardCopyStatus || "Copy"}</span></button>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(CONTACT_EMAIL)}#inbox`} target="_blank" rel="noreferrer" className="inline-flex rounded-lg border border-white/10 px-2.5 py-1.5 text-[10px] text-white/65 hover:bg-white/[0.06]">Open DB Cinema inbox</a>
                <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(CONTACT_EMAIL)}#settings/fwdandpop`} target="_blank" rel="noreferrer" className="inline-flex rounded-lg border border-white/10 px-2.5 py-1.5 text-[10px] text-white/65 hover:bg-white/[0.06]">Forwarding settings</a>
              </div>
              <details className="mt-2 text-[10px] leading-4 text-white/50">
                <summary className="cursor-pointer text-white/65">Setup steps</summary>
                <ol className="ml-4 mt-1 list-decimal space-y-1">
                  <li>In Gmail, open ⚙️ Settings → See all settings → Forwarding and POP/IMAP.</li>
                  <li>Add the copied address and confirm Google’s email sent to it in this site inbox.</li>
                  <li>Choose “Forward a copy”, keep Gmail’s copy, then Save Changes.</li>
                </ol>
              </details>
              <p className="mt-2 text-[10px] leading-4 text-white/40">Send a test message to Gmail and confirm it appears in this inbox. Forwarding is not verified automatically.</p>
            </div> : emailInbox?.authorized && <p className="mt-3 border-t border-white/[0.07] pt-3 text-[10px] text-amber-100/70">Set up forwarding to route renter replies to Gaffer.</p>}
          </details>}
          {isEmailStage && gmailNotice && <p role="status" className="rounded-xl border border-emerald-200/15 bg-emerald-200/[.05] p-3 text-xs leading-5 text-emerald-100/85 sm:col-span-2">{gmailNotice}</p>}
          {isEmailStage && gmailError && <p role="alert" className="mb-2 px-2 text-[11px] leading-5 text-rose-200">{gmailError}</p>}
          {isEmailStage && <div className="sm:col-span-2">
            <AuxiliaryInboxBoundary label="Incoming email review"><GmailInboundTriage token={token} /></AuxiliaryInboxBoundary>
            <AuxiliaryInboxBoundary label="Sent email review"><GmailSentTriage token={token} /></AuxiliaryInboxBoundary>
          </div>}
            </div>
        </dialog>}
      </div>
      </div>
      <div className={chatStyles.inbox}>
        <aside className={chatStyles.directory} data-conversation-open={selectedAny} aria-label="Rental inbox navigation">
      <div className={chatStyles.tabs} role="group" aria-label="Message channels">
        {([
          ["all", "Rentals", counts?.rentals ?? 0],
          ["general", "General", counts?.general ?? 0],
          ["emails", "Email", emailUnread],
        ] as const).map(([key, label, unreadCount]) => (
          <button
            key={key}
            aria-pressed={key === "all" ? isRentalStage : stage === key}
            aria-label={unreadCount > 0 ? `${label}, ${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}${key === "emails" ? " in recent threads" : ""}` : undefined}
            onClick={() => {
              if (stage === key) return;
              pendingEmailAddress.current = null;
              setRentalEmailTarget(null);
              setStage(key);
              setSelected(null);
              setSelectedEmail(null);
              window.history.replaceState(null, "", ownerConversationUrl({}));
            }}
            className={chatStyles.inboxTab}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              {key === "all" ? <path d="M4 5.5h16v11H9l-4.5 3v-3H4z" /> : key === "general" ? <><path d="M4 13v-2a8 8 0 0 1 16 0v2M4 13v4h3v-5H4m16 1v4h-3v-5h3M17 19c-1 1-2 1-4 1" /></> : <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m4 7 8 6 8-6" /></>}
            </svg>
            {label}
            {unreadCount > 0 && <span aria-hidden="true" className={chatStyles.inboxTabUnread}>{unreadCount > 99 ? "99+" : unreadCount}</span>}
          </button>
        ))}
      </div>

      <div className={chatStyles.inboxFilters}>
          <input
            ref={inboxSearch}
            aria-label={isEmailStage ? "Search email conversations" : stage === "general" ? "Search general conversations" : "Search rental conversations"}
            value={search}
            onChange={(e) => { pendingEmailAddress.current = null; if (!selectedEmail) setRentalEmailTarget(null); setChannelSearch(activeChannel, e.target.value); }}
            maxLength={254}
            placeholder={isEmailStage ? "Email, name, subject or rental ref…" : "Name, kit or chat history…"}
            className={chatStyles.inboxSearch}
          />
      {isEmailStage && <button ref={unreadEmailFilter} type="button" aria-pressed={unreadEmailsOnly} onClick={() => setUnreadEmailsOnly(current => !current)} className="min-h-11 shrink-0 rounded-xl border border-white/10 bg-white/[.04] px-3 text-xs text-white/75 aria-pressed:border-sky-300/35 aria-pressed:bg-sky-300/[.1] aria-pressed:text-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-200">Unread</button>}
      {isRentalStage && <label className={chatStyles.stageFilter}>
        <select aria-label="Filter rentals" value={stage} onChange={event => {
          setStage(event.target.value);
          setSelected(null);
          setSelectedEmail(null);
          window.history.replaceState(null, "", ownerConversationUrl({}));
        }}>
          <option value="all">All rentals</option>
          <option value="unread">Unread rentals</option>
          {RENTAL_STAGES.map(rentalStage => <option key={rentalStage} value={rentalStage}>{RENTAL_STAGE_LABELS[rentalStage]}</option>)}
        </select>
      </label>}
      </div>
          <div className={chatStyles.conversationList}>
            {historyTerm && <AuxiliaryInboxBoundary key={historyTerm} label="Message history">
              <InboxMessageHistory token={token} search={historyTerm} onOpen={(opener, accountId, bookingId, messageId) => {
                openRenterConversation(accountId, bookingId, messageId);
                focusConversationReader(opener, true);
              }} />
            </AuxiliaryInboxBoundary>}
            {isEmailStage && (emailStatusFailed || emailStatusAttempt > 0 && emailStatusPending) && <div ref={emailStatusNotice} role="status" className="flex flex-wrap items-center justify-between gap-2 px-3 text-xs text-amber-100/80">
              <span>{emailStatusFailed ? "Email status unavailable." : "Checking email status…"}</span>
              <button type="button" aria-disabled={!emailStatusFailed} className={chatStyles.inboxRecoveryButton} onClick={event => {
                if (!emailStatusFailed) return;
                emailStatusFocus.current = document.activeElement === event.currentTarget ? token : null;
                setEmailStatusAttempt(attempt => attempt + 1);
              }}>{emailStatusFailed ? "Retry email status" : "Checking…"}</button>
            </div>}
            {isEmailStage && emailInbox && !emailInbox.authorized && <p role="alert" className="p-6 text-center text-sm text-rose-100/60">Email inbox access is unavailable.</p>}
            {isEmailStage && !emailDirectoryDenied && emailDirectoryFailed && <div role="status" className="flex flex-wrap items-center justify-between gap-2 px-3 text-xs text-amber-100/80">
              <span>Couldn’t load the email list.</span>
              <button type="button" className={chatStyles.inboxRecoveryButton} onClick={() => setEmailDirectoryAttempt(attempt => attempt + 1)}>Retry email list</button>
            </div>}
            {isEmailStage && !emailDirectoryDenied && !emailDirectoryFailed && emailPages.status === "pending" && <p role="status" className="p-6 text-center text-sm text-white/55">{unreadEmailsOnly ? "Loading unread emails…" : "Loading emails…"}</p>}
            {!isEmailStage && directoryFailed && <div role="status" className="flex flex-wrap items-center justify-between gap-2 px-3 text-xs text-amber-100/80">
              <span>{isRentalStage ? "Couldn’t load rentals." : "Couldn’t load support chats."}</span>
              <button type="button" className={chatStyles.inboxRecoveryButton} onClick={retryDirectory}>{isRentalStage ? "Retry rentals" : "Retry support chats"}</button>
            </div>}
            {!isEmailStage && !directoryFailed && directory.status === "pending" && <p role="status" className="p-6 text-center text-sm text-white/55">{isRentalStage ? "Loading rental chats…" : "Loading support chats…"}</p>}
            {isEmailStage && visibleEmails.map((thread) => {
              const unreadEmails = standaloneEmailUnread(thread);
              return (
              <button
                key={thread._id}
                data-testid="admin-email-thread-row"
                data-email-thread-id={thread._id}
                aria-current={selectedEmail === thread._id}
                onClick={event => {
                  if (matchedRentalEmail?._id !== thread._id) setRentalEmailTarget(null);
                  pendingEmailAddress.current = null;
                  setSelected(null);
                  openLatestEmails(thread._id);
                  focusConversationReader(event.currentTarget, unreadEmailsOnly);
                }}
                className={`w-full min-w-0 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-200 ${selectedEmail === thread._id ? "border-sky-300/35 bg-sky-300/[0.09]" : "border-white/[0.07] bg-white/[0.025] hover:border-white/15 hover:bg-white/[0.05]"}`}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <p data-testid="admin-email-sender" className="min-w-0 truncate text-sm font-semibold text-white/90">{thread.name || thread.email}</p>
                  <time className="shrink-0 whitespace-nowrap text-[10px] tabular-nums text-white/55">{emailDate(thread.lastAt ?? thread.updatedAt)}</time>
                </div>
                <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                  <p className="min-w-0 flex-1 truncate text-xs font-medium text-sky-100/80">{thread.subject || "Customer email"}</p>
                  {thread.status === "human_requested" && <span aria-label="Human requested · urgent" className="shrink-0 rounded-full bg-rose-300/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-100">Needs reply</span>}
                  {thread.status === "closed" && <span className="shrink-0 rounded-full bg-emerald-300/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-100">Resolved</span>}
                  {unreadEmails > 0 && <span aria-label={`${unreadEmails} unread email ${unreadEmails === 1 ? "message" : "messages"}`} data-testid="admin-email-unread" className="shrink-0 rounded-full bg-sky-200 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-950">{unreadEmails}</span>}
                </div>
                <div className="mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                  {thread.rentalReference && <span className="shrink-0 text-[10px] font-medium tabular-nums text-amber-100/70" data-testid="admin-email-rental-reference">{thread.rentalReference}</span>}
                  {thread.lastText && <p className="min-w-0 flex-1 truncate text-white/55">{thread.lastText}</p>}
                </div>
              </button>
            );})}
            {!isEmailStage && visible.map((r) => (
              <div key={r._id} className={chatStyles.directoryCard} data-selected={focus?._id === r._id}>
              <button
                data-testid="admin-rental-conversation-row"
                data-inbox-conversation-id={r._id}
                aria-current={focus?._id === r._id}
                onClick={event => {
                  setSelected(r._id);
                  window.history.replaceState(null, "", ownerConversationUrl(stage === "general" ? { accountId: r._id } : { bookingId: r._id }));
                  focusConversationReader(event.currentTarget);
                }}
                className={chatStyles.directoryCardButton}
              >
                <div className={chatStyles.directoryCardRow}>
                  <span className={chatStyles.directoryInitial} aria-hidden="true">{(r.name || r.guestEmail || "G").trim().charAt(0).toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white/90">
                      {r.name || r.guestEmail || "Guest renter"}
                    </p>
                    <p className="mt-1 truncate text-xs text-white/45">
                      {rentalTitle(r.items[0]?.title ?? "General conversation")}
                    </p>
                    <p className="mt-2 truncate text-xs text-white/60">
                      {r.lastMessage ?? (r.accountId ? "Conversation ready" : "Renter account not created yet")}
                    </p>
                  </div>
                  {r.unreadOwner > 0 && (
                    <span className="h-fit rounded-full bg-accent-500 px-2 py-0.5 text-[10px] text-white">
                      {r.unreadOwner}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-between text-[10px] text-white/35">
                  <span>{r.status === "support" ? "General" : rentalStageLabel(r)}</span>
                  <span>
                    {r.start ? rentalDate(r.start, r.end) : "General conversation"}
                  </span>
                </div>
              </button>
              {!!r.items.length && <div className="mt-2"><CompactRentalImages items={r.items} /></div>}
              </div>
            ))}
            {!isEmailStage && directory.canLoadMore && (
              <button
                onClick={() => directory.loadMore(50)}
                className="rounded-full border border-white/10 p-3 text-xs text-white/50"
              >
                {isRentalStage ? "Load older rentals" : "Load older support chats"}
              </button>
            )}
            {isEmailStage && !emailDirectoryDenied && emailDirectoryReady && emailPages.canLoadMore && (
              <button
                type="button"
                onClick={() => emailPages.loadMore(50)}
                className="rounded-full border border-sky-300/15 p-3 text-xs text-sky-100/65 hover:bg-sky-300/[0.06]"
              >
                {unreadEmailsOnly ? "Load more unread emails" : "Load older emails"}
              </button>
            )}
            {isEmailStage && !emailDirectoryDenied && !visibleEmails.length && emailDirectoryReady && (
              <p className="p-6 text-center text-sm text-white/55">{unreadEmailsOnly ? (emailPages.canLoadMore ? "No matching unread conversations on this page." : "No unread email conversations found.") : exactEmailSearch ? "No email conversations found for this address." : emailSearch ? `No matches in loaded emails.${emailPages.canLoadMore ? " Load older emails to search further." : ""}` : "No email conversations found."}</p>
            )}
            {!isEmailStage && !visible.length && !historyTerm && directory.status === "success" && (
              <p className="p-6 text-center text-sm text-white/30">
                {search.trim() ? `No matches in loaded conversation previews.${directory.canLoadMore ? " Load older conversations to search further." : ""}` : stage === "unread" ? "No unread rental conversations." : isRentalStage ? "No rentals in this view." : "No support chats yet."}
              </p>
            )}
          </div>
        </aside>
        <div ref={conversationPane} tabIndex={-1} aria-label="Conversation reader" data-testid="admin-inbox-conversation-pane" className={`${chatStyles.inboxConversationPane} ${selectedAny ? "flex min-h-0 min-w-0 flex-col" : "hidden min-h-0 min-w-0 flex-col lg:flex"}`}>
          {selectedAny && <button
            type="button"
            onClick={returnToConversationList}
            className={`mb-2 min-h-11 self-start rounded-xl px-2 text-xs text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-200 [@media(max-height:500px)]:mb-0 ${isEmailStage && unreadEmailsOnly ? "" : "lg:hidden"}`}
          >
            <span aria-hidden="true">← </span>{isEmailStage ? unreadEmailsOnly ? "Back to unread emails" : "All emails" : isRentalStage ? "All rental conversations" : "All support chats"}
          </button>}
        {alertOpenMessage && <div data-testid="alert-open-status" className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/20 bg-amber-200/[.05] px-3 py-2 text-xs leading-5 text-amber-100">
          <span role="status">{alertOpenMessage}</span>
          {alertRetry && <button type="button" onClick={event => {
            retryAlertAcknowledgement(alertRetry);
            focusConversationReader(event.currentTarget, true);
          }} className="min-h-11 rounded-lg border border-amber-100/25 px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100">Mark alert read</button>}
          {!alertRetry && isEmailStage && emailAlertTarget?.threadId === selectedEmail && <button type="button" onClick={leaveUnavailableEmailSource} className="min-h-11 rounded-lg border border-amber-100/25 px-3">Open latest emails</button>}
        </div>}
        {isEmailStage ? (
          selectedEmail ? <EmailConversationPanel key={`${selectedEmail}:${emailReaderRevision}`} token={token} threadId={selectedEmail} onOpenRenterChat={openRenterConversation} replyState={emailReplies} threadReadAttempt={emailThreadReadAttempt} retryRead={retryEmailThread} alertTarget={emailAlertTarget?.threadId === selectedEmail ? emailAlertTarget : null} onAlertTargetReady={onEmailAlertTargetReady} /> : (
            <div data-testid="admin-inbox-empty-state" className={chatStyles.inboxEmptyState} role={rentalEmailTarget ? "status" : undefined}>
              <span className={chatStyles.inboxEmptyGlyph} aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m5 7 7 6 7-6"/></svg>
              </span>
              <h3>{rentalEmailTarget ? rentalEmailLookupFailed ? "Couldn’t open the rental email" : matchedRentalEmail === null ? "No linked rental email found" : "Finding the rental email…" : "Select a conversation"}</h3>
              {rentalEmailLookupFailed && rentalEmailTarget ? <>
                <p>There was a problem checking for the linked email.</p>
                <button type="button" onClick={retryRentalEmail} className="mt-2 min-h-11 rounded-xl border border-sky-100/20 px-3 text-xs text-white/85">Retry finding rental email</button>
              </> : rentalEmailTarget && matchedRentalEmail === null ? <button type="button" className="mt-2 min-h-11 rounded-xl border border-sky-100/20 px-3 text-xs text-white/85" onClick={() => {
                pendingEmailAddress.current = null;
                setChannelSearch("emails", rentalEmailTarget.email);
                setRentalEmailTarget(null);
              }}>Search for renter email</button> : !rentalEmailTarget ? <p>Email threads and reply tools open here.</p> : null}
            </div>
          )
        ) : focus ? (
          <div ref={controlRoot} className={chatStyles.inboxSelection}>
            <AccountControlSearch contextKey={`${focus._id}:${focus.status}`} rentalSelected={focus.status !== "support"} notice={controlNotice} onSelect={openInboxControl} />
            {focus.status !== "support" && focus.accountId && <details className="mb-2 rounded-xl border border-white/10 bg-white/[.025] p-3 text-sm text-amber-100"><summary className="cursor-pointer">Ask Gaffer · private</summary><AdminGaffer key={`${focus.accountId}:${focus._id}`} token={token} accountId={String(focus.accountId)} bookingId={String(focus._id)} onOpenControl={openInboxControl} inRentalInbox onOpenConversation={(accountId, bookingId) => openRenterConversation(accountId, bookingId)} /></details>}
            <RentalConversation
              key={focus._id}
              token={token}
              admin
              renterDisplayName={focus.name || focus.guestEmail || "Guest renter"}
              openRevision={focusRevision+navigationRevision}
              historyTarget={historyTarget?.conversationId === String(focus._id) ? historyTarget : null}
              bookingId={focus.status === "support" ? undefined : focus._id}
              accountId={focus.accountId ?? undefined}
              title={rentalTitle(focus.items[0]?.title ?? "General conversation")}
              stage={focus.status}
              stageLabel={focus.status === "support" ? "General" : rentalStageLabel(focus)}
              bookingSummary={{items: focus.items.map(item => ({ listingId: "listingId" in item && typeof item.listingId === "string" ? item.listingId : undefined, title: item.title, qty: item.qty, imageSources: item.imageSources?.length ? item.imageSources : item.heroImage ? [item.heroImage] : [] })), dates: focus.start ? rentalDate(focus.start, focus.end) : "General conversation", count: focus.items.length, ...(focus.status !== "support" && focus.items.length ? {handover: `Collection / delivery: ${rentalHandoverLabel({lineItems:focus.items},"pickup")} · Return: ${rentalHandoverLabel({lineItems:focus.items},"return")} · London time`} : {})}}
              escalated={focus.escalated}
              onReviewEquipmentEnquiry={focus.status !== "support" ? (messageId, replacement) => {
                const control = accountControls.find(item => item.id === (replacement ? "swap" : "add-item"));
                if (!control) return;
                openInboxControl(replacement ? control : { ...control, selector: undefined });
                setEquipmentEnquiry({ bookingId: String(focus._id), messageId, replacement, sequence: Date.now() });
              } : undefined}
              onOpenRentalEmailThread={focus.status !== "support" ? openRentalEmailThread : undefined}
              showSeparateAdminPriceTools={false}
              tools={
                focus.status !== "support" ? (
                  <>
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2 text-xs text-white/60">
                      <span>Rental total</span>
                      <strong className="text-sm text-white">{formatGbp(focus.total)}</strong>
                    </div>
                    {"idVerifyStatus" in focus && focus.idVerifyStatus === "verified" && <PossibleRestrictedIdentityMatch token={token} bookingId={focus._id} onOpenAccount={openMatchedAccountChat} />}
                    {focus.accountId && (documentsControl && focusedAccountEmail && onOpenAccountControl ? <button
                      type="button"
                      data-testid="admin-inbox-open-documents"
                      className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2 text-left text-xs font-medium text-white/85 hover:border-[#d7b49b]/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#d7b49b]"
                      onClick={() => openInboxControl(documentsControl)}
                    >Verification documents <span aria-hidden="true">↗</span></button> : <details className={chatStyles.operationDetails}>
                      <summary>Verification documents</summary>
                      <AccountDocuments token={token} accountId={focus.accountId} verified={"idVerifyStatus" in focus && focus.idVerifyStatus === "verified"} verificationExpiresAt={"verificationReadinessExpiresAt" in focus ? focus.verificationReadinessExpiresAt : null} embedded />
                    </details>)}
                    <details data-testid="inbox-manage-rental" className={chatStyles.operationDetails}>
                      <summary>Manage this rental</summary>
                      <RentalOrderTools
                        key={focus._id}
                        token={token}
                        bookingId={focus._id}
                        showBookingContext={false}
                        showHandoverDetails
                        showPriceTools
                        compactControls
                        equipmentEnquiry={equipmentEnquiry && equipmentEnquiry.bookingId === String(focus._id) ? equipmentEnquiry : undefined}
                      />
                      <AdminDroneLicence key={`licence-${focus._id}`} token={token} bookingId={focus._id} />
                    </details>
                  </>
                ) : undefined
              }
            />
          </div>
        ) : !selected && !selectedConversationFailed && !conversationRetryPending ? (
          <div data-testid="admin-inbox-empty-state" className={chatStyles.inboxEmptyState}>
            <span className={chatStyles.inboxEmptyGlyph} aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11.5a8 8 0 0 1-8 8H8l-4 2v-6a8 8 0 1 1 16-4Z"/><path d="M8 11h8m-8 4h5"/></svg>
            </span>
            <h3>{isRentalStage ? "Rental conversations" : "Support chats"}</h3>
            <p>{stage === "general" ? "Choose a general conversation to start." : "Choose a rental to start."}</p>
          </div>
        ) : (
          <div role={selectedConversationFailed ? "alert" : selected ? "status" : undefined} className="grid min-h-0 flex-1 place-content-center gap-1 rounded-3xl border border-white/[0.06] p-5 text-center text-sm text-white/60">
            {selectedConversationFailed || conversationRetryPending ? <>
              <p>{conversationRetryPending ? "Opening conversation…" : "Couldn’t load this conversation."}</p>
              <button ref={conversationRetryButton} type="button" aria-disabled={conversationRetryPending} onClick={event => {
                if (conversationRetryPending) return;
                conversationRetryFocus.current = document.activeElement === event.currentTarget ? conversationRetryScope : null;
                retryConversation();
              }} className="mx-auto mt-2 min-h-11 rounded-xl border border-white/15 px-3 text-xs text-white/85">{conversationRetryPending ? "Retrying…" : "Retry loading conversation"}</button>
            </> : selected ? selectedConversation === undefined ? "Opening conversation…" : "This conversation is unavailable. Choose another conversation." : stage === "general" ? "Choose a general conversation to start." : "Choose a rental to start."}
          </div>
        )}
        </div>
      </div>
    </section>
  );
}
