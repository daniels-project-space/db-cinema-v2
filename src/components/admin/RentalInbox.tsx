"use client";
import { formatGbp } from "@/lib/pricing";
import { CONTACT_EMAIL } from "@/lib/site";
import { emailDeliveryStatusLabel, type ResendDeliveryStatus } from "../../../shared/emailDeliveryStatus";
import { RentalKit } from "@/components/rentals/RentalKit";
import { CompactRentalImages } from "./CompactRentalImages";
import { RentalOrderTools } from "./RentalOrderTools";
import { RestrictedIdentityAlertFailures } from "./RestrictedIdentityAlertFailures";
import { OrphanPriceRefunds } from "./OrphanPriceRefunds";
import { PossibleRestrictedIdentityMatch } from "./PossibleRestrictedIdentityMatch";
import { AccountDocuments } from "./AccountDocuments";
import { AccountControlSearch } from "./AdminControlFinder";
import { accountControls, type AccountControl } from "./accountControlSearch";
import { AdminGaffer } from "./AdminGaffer";
import { AdminDroneLicence } from "@/components/rentals/DroneLicence";
import { Component, Fragment, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createClientRequestId } from "@/lib/clientRequestId";
import { useQuery, usePaginatedQuery, useMutation, useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { api } from "@cvx/_generated/api";
import chatStyles from "@/components/rentals/RentalConversation.module.css";
import { RentalConversation } from "@/components/rentals/RentalConversation";
import { ownerConversationUrl } from "../../../shared/ownerConversationRoute";
import { ADMIN_NOTIFICATION_CATEGORIES, categoryAlertGroups, emailAlertReadiness, hideIdentityFailureDuplicates, visibleAdminAlertCount } from "../../../shared/adminNotificationPresentation";
import { rentalStageLabel } from "../../../shared/rentalReadiness";
import { rentalHandoverLabel } from "../../../shared/rentalHandover";
import {
  rentalTitle,
  rentalDate,
  RENTAL_STAGES,
  RENTAL_STAGE_LABELS,
} from "@/lib/rentalPresentation";

function emailDate(timestamp?: number) {
  if (!timestamp || !Number.isFinite(timestamp)) return "Time unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(timestamp));
}

function GmailInboundTriage({ token }: { token: string }) {
  const [pages, setPages] = useState<Array<string | undefined>>([undefined]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const result = useQuery((api as any).gmailConnection.inboundTriage, { token, ...(pages.at(-1) ? { cursor: pages.at(-1) } : {}) }) as { authorized: boolean; mailbox?: string; items: Array<{ messageId: string; threadId?: string; reason: string; createdAt: number }>; nextCursor?: string } | undefined;
  const markReviewed = useMutation((api as any).gmailConnection.markInboundReviewed);
  if (!result?.authorized || (!result.items.length && pages.length === 1)) return null;
  return <details className="mb-3 rounded-2xl border border-amber-300/20 bg-amber-300/[.04] p-3">
    <summary className="cursor-pointer text-xs font-semibold text-amber-100">Incoming emails to review · {result.items.length}{result.nextCursor ? "+" : ""}</summary>
    <p className="mt-2 text-[11px] text-white/60">These messages stay in Gmail. No automatic reply was sent.</p>
    {result.items.map(item => <div key={item.messageId} className="mt-2 rounded-xl border border-white/10 bg-black/20 p-3">
      <p className="text-xs font-medium text-white/85">{item.reason === "invalid_sender" ? "Sender needs checking" : "Recipient needs checking"}</p>
      <p className="mt-1 text-[11px] text-white/50">{emailDate(item.createdAt)}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(result.mailbox ?? "")}#${item.threadId ? `all/${encodeURIComponent(item.threadId)}` : "inbox"}`} target="_blank" rel="noreferrer" className="rounded-lg border border-amber-200/30 px-3 py-2 text-xs text-amber-100">Open in Gmail ↗</a>
        <button type="button" disabled={!!pending} onClick={async () => { if (!window.confirm("Mark this email as checked? This does not import it or send a reply.")) return; setPending(item.messageId); setError(""); try { if (!await markReviewed({ token, messageId: item.messageId })) setError("This email is no longer in the review queue."); } catch { setError("Could not mark this email as checked. Try again."); } finally { setPending(""); } }} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-white/75 disabled:opacity-50">{pending === item.messageId ? "Saving…" : "Mark checked (no reply)"}</button>
      </div>
    </div>)}
    {(pages.length > 1 || result.nextCursor) && <div className="mt-3 flex gap-2 text-xs"><button type="button" disabled={pages.length === 1} onClick={() => setPages(current => current.slice(0, -1))} className="rounded-lg border border-white/15 px-3 py-2 disabled:opacity-30">Previous</button><button type="button" disabled={!result.nextCursor} onClick={() => result.nextCursor && setPages(current => [...current, result.nextCursor])} className="rounded-lg border border-white/15 px-3 py-2 disabled:opacity-30">Next</button></div>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-200">{error}</p>}
  </details>;
}

function GmailSentTriage({ token }: { token: string }) {
  const [pages, setPages] = useState<Array<string | undefined>>([undefined]);
  const result = useQuery((api as any).gmailConnection.sentTriage, { token, ...(pages.at(-1) ? { cursor: pages.at(-1) } : {}) }) as { authorized: boolean; mailbox?: string; replayGap?: boolean; inboundHistoryGap?: boolean; items: Array<{ messageId: string; stagedAt: number; reason?: string }>; nextCursor?: string } | undefined;
  const retry = useMutation((api as any).gmailConnection.retrySentTriage);
  const dismiss = useMutation((api as any).gmailConnection.dismissSentTriage);
  const retryReplay = useMutation((api as any).gmailConnection.retrySentReplay);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  if (!result?.authorized || (!result.items.length && pages.length === 1 && !result.replayGap && !result.inboundHistoryGap)) return null;
  return <details className="mb-3 rounded-2xl border border-amber-300/20 bg-amber-300/[.04] p-3">
    <summary className="cursor-pointer text-xs font-semibold text-amber-100">Email history needs attention · {result.items.length}{result.nextCursor ? "+" : ""}</summary>
    {result.inboundHistoryGap && <p className="mt-2 rounded-xl border border-amber-300/25 bg-black/20 p-3 text-xs text-amber-100">Some earlier incoming email may be missing. Check Gmail for the complete history.</p>}
    {result.replayGap && <div className="mt-2 rounded-xl border border-amber-300/25 bg-black/20 p-3"><p className="text-xs font-semibold text-amber-100">Some sent history could not be checked</p><p className="mt-1 text-[11px] text-white/65">Incoming email continues. Check Gmail before relying on this conversation history.</p><button type="button" disabled={!!pending} onClick={async () => { setPending("replay"); setError(""); try { if (!await retryReplay({ token })) setError("This issue is no longer available."); } catch { setError("Could not retry. Please try again."); } finally { setPending(""); } }} className="mt-2 rounded-lg border border-amber-300/25 px-2 py-1 text-[10px] text-amber-100/80 disabled:opacity-50">{pending === "replay" ? "Working…" : "Retry history check"}</button></div>}
    <p className="mt-2 text-[11px] text-white/50">These emails were not linked automatically. Check the recipient and conversation in Gmail before retrying.</p>
    {result.items.map(item => <div key={item.messageId} className="mt-2 rounded-xl border border-white/10 bg-black/20 p-2.5">
      <p className="text-xs text-white/80">{item.reason || "Matching needs review"}</p><p className="mt-1 text-[10px] text-white/40">{emailDate(item.stagedAt)}</p>
      <div className="mt-2 flex flex-wrap gap-2">{result.mailbox && <a href={`https://mail.google.com/mail/?authuser=${encodeURIComponent(result.mailbox)}#all/${encodeURIComponent(item.messageId)}`} target="_blank" rel="noreferrer" className="rounded-lg border border-white/15 px-2 py-1 text-[10px] text-white/70">Open in Gmail ↗</a>}<button type="button" disabled={!!pending} onClick={async () => { setPending(item.messageId); setError(""); try { if (!await retry({ token, messageId: item.messageId })) setError("This item is no longer available."); } catch { setError("Could not retry. Please try again."); } finally { setPending(""); } }} className="rounded-lg border border-amber-300/25 px-2 py-1 text-[10px] text-amber-100/80 disabled:opacity-50">{pending === item.messageId ? "Working…" : "Retry matching"}</button><button type="button" disabled={!!pending} onClick={async () => { if (!window.confirm("Remove from this queue? The email stays in Gmail and will not be imported automatically.")) return; setPending(item.messageId); setError(""); try { if (!await dismiss({ token, messageId: item.messageId })) setError("This item is no longer available."); } catch { setError("Could not remove this item. Please try again."); } finally { setPending(""); } }} className="rounded-lg border border-white/15 px-2 py-1 text-[10px] text-white/65 disabled:opacity-50">Remove from queue</button></div>
    </div>)}
    {(pages.length > 1 || result.nextCursor) && <div className="mt-3 flex gap-2 text-[11px]"><button type="button" disabled={pages.length === 1} onClick={() => setPages(current => current.slice(0, -1))} className="rounded-lg border border-white/15 px-2 py-1 disabled:opacity-30">Previous</button><button type="button" disabled={!result.nextCursor} onClick={() => result.nextCursor && setPages(current => [...current, result.nextCursor])} className="rounded-lg border border-white/15 px-2 py-1 disabled:opacity-30">Next</button></div>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-200">{error}</p>}
  </details>;
}

function EmailConversationPanel({
  token,
  threadId,
  onOpenRenterChat,
}: {
  token: string;
  threadId: any;
  onOpenRenterChat: (accountId: string, bookingId?: string) => void;
}) {
  const data = useQuery(api.emailInbox.adminThread, { token, threadId });
  const sendOwnerReply = useAction(api.emailInbox.sendOwnerReply);
  const markRead = useMutation(api.emailInbox.markRead);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [repeatPending, setRepeatPending] = useState(false);
  const [separateChat, setSeparateChat] = useState<{ threadId: string; text: string; requestId: string; forceRepeat: boolean } | null>(null);
  const replyAttempts = useRef(new Map<string, { text: string; replyId: string }>());
  const replyConfigured = data?.authorized === true && data.replyConfigured === true;
  const replySetupStatus = data?.authorized === true ? data.replySetupStatus : undefined;
  const replyDeliveryStatus = data?.authorized === true ? data.replyDeliveryStatus : null;
  const thread = data?.authorized ? data.thread : null;
  const messages = data?.authorized ? data.messages : [];
  const crossPending = separateChat?.threadId === String(threadId) && separateChat.text === draft.trim();

  useEffect(() => {
    if (!thread || !thread.unreadOwner) return;
    void markRead({ token, threadId }).catch(() => {
      setError("This email opened, but its unread marker could not be cleared.");
    });
  }, [thread?.unreadOwner, threadId, token, markRead]);

  useEffect(() => { setRepeatPending(false); setSeparateChat(null); }, [threadId]);

  async function sendReply(forceRepeat = false, separateFromChatRequestId?: string) {
    const text = draft.trim();
    if (!text || sending) return;
    const threadKey = String(threadId);
    if (separateFromChatRequestId && (!separateChat || separateChat.threadId !== threadKey || separateChat.text !== text || separateChat.requestId !== separateFromChatRequestId || separateChat.forceRepeat !== forceRepeat)) return;
    const previousAttempt = replyAttempts.current.get(threadKey);
    const attempt = previousAttempt?.text === text
      ? previousAttempt
      : { text, replyId: createClientRequestId() };
    replyAttempts.current.set(threadKey, attempt);
    setSending(true);
    setError("");
    try {
      const result = await sendOwnerReply({ token, threadId, replyId: attempt.replyId, text, ...(forceRepeat ? { forceRepeat: true } : {}), ...(separateFromChatRequestId ? { separateFromChatRequestId } : {}) });
      if (result.alreadySent) { setSeparateChat(null); setRepeatPending(true); return; }
      if (result.uncertain) throw new Error("Delivery unclear — check before sending again.");
      if (!result.ok) throw new Error(result.busy ? "A reply is already being sent. Wait a moment and refresh." : "The email reply could not be sent.");
      if (replyAttempts.current.get(threadKey)?.replyId === attempt.replyId) replyAttempts.current.delete(threadKey);
      setRepeatPending(false);
      setSeparateChat(null);
      setDraft((currentDraft) => currentDraft.trim().slice(0, 12_000) === text ? "" : currentDraft);
    } catch (cause) {
      const data = (cause as { data?: { code?: unknown; channel?: unknown; requestId?: unknown } })?.data;
      if (data?.code === "OWNER_CROSS_CHANNEL_REVIEW" && data.channel === "chat" && typeof data.requestId === "string" && data.requestId) {
        setSeparateChat({ threadId: threadKey, text, requestId: data.requestId, forceRepeat });
        setError("");
      } else setError(cause instanceof Error ? cause.message : "The email reply could not be sent.");
    } finally {
      setSending(false);
    }
  }

  function submitReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!repeatPending && !crossPending) void sendReply();
  }

  if (data === undefined) {
    return <div className="flex min-h-[450px] items-center justify-center rounded-3xl border border-sky-300/15 text-sm text-sky-100/50">Opening email…</div>;
  }
  if (!data.authorized || !thread) {
    return <div className="flex min-h-[450px] items-center justify-center rounded-3xl border border-rose-300/15 text-sm text-rose-100/60">This email thread is unavailable.</div>;
  }

  return (
    <section aria-label="Email conversation" className="flex min-h-[600px] flex-col overflow-hidden rounded-3xl border border-sky-300/15 bg-slate-950/70">
      <header className="border-b border-sky-300/10 bg-sky-400/[0.06] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-sky-300/20 bg-sky-300/[0.08] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-100">
              <span aria-hidden="true">✉</span> Email
            </div>
            <h3 className="break-words text-lg font-semibold text-white">{thread.subject || "Customer email"}</h3>
            <p className="mt-1 break-all text-xs text-white/55">{thread.name ? `${thread.name} · ` : ""}{thread.email}</p>
            {thread.status === "human_requested" && <p role="status" className="mt-3 inline-flex rounded-full border border-rose-300/25 bg-rose-300/[0.08] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-rose-100">Human requested · urgent</p>}
            {thread.status === "closed" && <p role="status" className="mt-3 inline-flex rounded-full border border-emerald-300/25 bg-emerald-300/[0.08] px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-emerald-100">Resolved by Gaffer</p>}
          </div>
          {thread.accountId && (
            <button type="button" onClick={() => onOpenRenterChat(String(data.rentalConversation?.accountId ?? thread.accountId), data.rentalConversation?.bookingId ? String(data.rentalConversation.bookingId) : undefined)} className="rounded-full border border-emerald-300/20 bg-emerald-300/[0.06] px-3 py-2 text-xs text-emerald-100/80 hover:bg-emerald-300/[0.12]">
              {data.rentalConversation ? "Open rental conversation" : "Open renter chat"}
            </button>
          )}
        </div>
      </header>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6" aria-live="polite">
        {!messages.length && <p className="text-sm text-white/40">No messages in this email thread.</p>}
        {messages.map((message: any) => {
          const fromCustomer = message.direction === "in";
          return (
            <article key={message._id} className={`max-w-[92%] rounded-2xl border p-4 ${fromCustomer ? "mr-auto border-white/[0.08] bg-white/[0.035]" : "ml-auto border-sky-300/15 bg-sky-300/[0.07]"}`}>
              <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-white/45">
                <span className={fromCustomer ? "text-white/70" : "text-sky-100/80"}>{fromCustomer ? (thread.name || thread.email) : "DB Cinema"}</span>
                <span>·</span>
                <time dateTime={new Date(message.at).toISOString()}>{emailDate(message.at)}</time>
                {message.state !== (fromCustomer ? "received" : "sent") && <span className={`rounded-full px-2 py-0.5 ${message.state === "uncertain" ? "border border-amber-200/25 bg-amber-200/15 font-semibold text-amber-50" : "bg-amber-200/10 text-amber-100/70"}`}>{message.state === "uncertain" ? "Delivery unclear" : message.state === "superseded" ? "Newer email received" : message.state}</span>}
                {!fromCustomer && message.state === "sent" && !(message.recipientDeliveryStatuses?.length) && (
                  <span className="rounded-full border border-sky-200/15 bg-sky-200/[0.06] px-2 py-0.5 text-sky-100/65">
                    {message.resendEmailId ? "Awaiting delivery status" : "Provider accepted · status unavailable"}
                  </span>
                )}
                {!fromCustomer && message.recipientDeliveryStatuses?.map((delivery: any) => {
                  const failed = ["bounced", "suppressed", "failed", "complained"].includes(delivery.status);
                  return (
                    <span
                      key={`${delivery.recipient}:${delivery.eventId}`}
                      title={delivery.reason ? `${delivery.recipient}: ${delivery.reason}` : delivery.recipient}
                      className={`max-w-full truncate rounded-full border px-2 py-0.5 ${failed ? "border-rose-300/20 bg-rose-300/[0.06] text-rose-100/75" : delivery.status === "delivered" ? "border-emerald-300/20 bg-emerald-300/[0.06] text-emerald-100/75" : "border-amber-300/20 bg-amber-300/[0.06] text-amber-100/75"}`}
                    >
                      {emailDeliveryStatusLabel(delivery.status as ResendDeliveryStatus)} · {delivery.recipient}
                    </span>
                  );
                })}
              </div>
              {message.subject && fromCustomer && <p className="mb-2 text-xs font-medium text-white/60">Subject: {message.subject}</p>}
              <p className="whitespace-pre-wrap break-words text-sm leading-6 text-white/85">{message.text}</p>
            </article>
          );
        })}
      </div>

      <form onSubmit={submitReply} className="border-t border-sky-300/10 bg-white/[0.02] p-4 sm:p-5">
        {replyDeliveryStatus && <p role="alert" className={`mb-3 rounded-xl border px-3 py-2 text-xs leading-5 ${replyDeliveryStatus === "uncertain" ? "border-amber-200/25 bg-amber-200/[0.08] text-amber-50" : "border-sky-200/20 bg-sky-200/[0.06] text-sky-100/80"}`}>{replyDeliveryStatus === "uncertain" ? "Delivery unclear — check before sending again. The earlier email may have reached the renter, so this reply is paused." : "An email reply is already sending. Wait a moment before trying again."}</p>}
        <label htmlFor="email-owner-reply" className="mb-2 block text-xs font-medium text-white/65">Reply by email</label>
        <textarea id="email-owner-reply" value={draft} disabled={!replyConfigured || !!replyDeliveryStatus} onChange={(event) => {
          const nextDraft = event.target.value;
          const nextText = nextDraft.trim().slice(0, 12_000);
          const currentAttempt = replyAttempts.current.get(String(threadId));
          if (currentAttempt && currentAttempt.text !== nextText) replyAttempts.current.delete(String(threadId));
          setRepeatPending(false);
          setSeparateChat(null);
          setDraft(nextDraft);
        }} rows={4} maxLength={12000} placeholder={replyDeliveryStatus === "uncertain" ? "Delivery unclear — check before sending again" : replyDeliveryStatus === "sending" ? "Email reply is sending…" : replyConfigured ? "Write an email reply…" : "Email replies are temporarily unavailable"} className="w-full resize-y rounded-2xl border border-white/10 bg-black/20 p-3 text-sm leading-6 text-white outline-none placeholder:text-white/25 focus:border-sky-300/35 disabled:cursor-not-allowed disabled:opacity-45" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-white/40">{replyConfigured ? `Replies send from ${CONTACT_EMAIL}; replies return to this tracked email thread.` : replySetupStatus === "missing_business_sender" ? "Business email sending is not configured." : "Email reply routing is not configured yet."}</p>
          <button type="submit" disabled={!replyConfigured || !!replyDeliveryStatus || sending || repeatPending || crossPending || !draft.trim()} className="rounded-full bg-sky-200 px-4 py-2 text-xs font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-40">{sending ? "Sending…" : replyDeliveryStatus ? "Reply paused" : "Send email reply"}</button>
        </div>
        {repeatPending && !crossPending && <div role="alert" className="mt-3 rounded-xl border border-amber-200/25 bg-amber-200/[.08] p-3 text-xs text-amber-50"><p>An identical reply was already accepted for this email. Check the thread before sending it again.</p><button type="button" disabled={sending || !!replyDeliveryStatus} onClick={() => void sendReply(true)} className="mt-2 rounded-full border border-amber-200/40 px-3 py-2 font-semibold disabled:opacity-40">Send the same reply again</button></div>}
        {separateChat?.threadId === String(threadId) && separateChat.text === draft.trim() && <div role="alert" data-testid="email-cross-channel-confirmation" className="mt-3 rounded-xl border border-amber-200/25 bg-amber-200/[.08] p-3 text-xs text-amber-50"><p>A chat message is still being checked. It may have reached the renter, and this separate email may also reach them. Review before sending.</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={sending || !!replyDeliveryStatus} onClick={() => void sendReply(separateChat.forceRepeat, separateChat.requestId)} className="rounded-full border border-amber-200/40 px-3 py-2 font-semibold disabled:opacity-40">Send separate email</button><button type="button" disabled={sending} onClick={() => setSeparateChat(null)} className="rounded-full px-3 py-2 text-white/70">Keep draft without sending</button></div></div>}
        {error && <p role="alert" className="mt-3 text-xs leading-5 text-rose-200">{error}</p>}
      </form>
    </section>
  );
}

class AuxiliaryInboxBoundary extends Component<{ label: string; children: ReactNode }, { failed: boolean; attempt: number }> {
  state = { failed: false, attempt: 0 };

  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <div role="status" className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-amber-100/80">
      <span>{this.props.label} unavailable</span>
      <button type="button" className="underline underline-offset-2" onClick={() => this.setState(state => ({ failed: false, attempt: state.attempt + 1 }))}>Retry</button>
    </div>;
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}

type InboxAlert = FunctionReturnType<typeof api.adminNotifications.priorityUnread>[number];

function InboxAttention({ token, pendingId, onOpen }: { token: string; pendingId?: string; onOpen: (alert: InboxAlert, ids: string[]) => void }) {
  const alertPages = usePaginatedQuery(api.adminNotifications.unreadPage, { token }, { initialNumItems: 30 });
  const priorityAlerts = useQuery(api.adminNotifications.priorityUnread, { token }) ?? [];
  const identityFailures = useQuery(api.restrictedIdentityAlerts.attention, { token });
  const identityRechecks = useQuery(api.restrictedIdentityAlerts.recheckAttention, { token });
  const notifications = hideIdentityFailureDuplicates([...new Map([...priorityAlerts, ...alertPages.results].map(alert => [alert._id, alert])).values()], identityFailures, identityRechecks);
  const alertCount = visibleAdminAlertCount(notifications);
  const canLoadOlder = alertPages.status === "CanLoadMore";
  const loadingOlder = alertPages.status === "LoadingMore";
  const [showAttention, setShowAttention] = useState(false);
  if (!alertCount && !canLoadOlder && !loadingOlder) return null;
  return <div className={chatStyles.attentionPanel}>
    <button type="button" onClick={() => setShowAttention(v => !v)} aria-expanded={showAttention} aria-controls="rental-attention-list" className={chatStyles.attentionToggle}><span>Needs your attention</span>{alertCount > 0 && <span className="rounded-full bg-[#b98160]/15 px-2 py-1">{alertCount} loaded</span>}</button>
    {showAttention && <div id="rental-attention-list" className={chatStyles.attentionList}>{ADMIN_NOTIFICATION_CATEGORIES.map(category => {
      const groups = categoryAlertGroups(notifications, category);
      if (!groups.length) return null;
      return <section key={category} aria-label={category}><h3 className="px-3 pt-3 text-xs font-semibold text-white/65">{category} · {groups.length}</h3>{groups.map(({alert:n,ids}) => <button key={n._id} type="button" onClick={() => onOpen(n, ids)} aria-busy={pendingId===n._id} className={chatStyles.attentionItem}>
      <span className="block text-xs font-medium text-white/85">{ids.length > 1 ? `${ids.length} new messages` : n.title}{(n.bookingId || n.accountId) && ` · ${n.renterName}`}</span><span className="mt-1 block text-[10px] text-[#d7b49b]">{n.emailThreadId ? "Email conversation" : n.bookingId ? RENTAL_STAGE_LABELS[n.rentalStage] ?? "Rental conversation" : n.accountId ? "General support" : "System alert · Select to mark read"}</span><span className="mt-2 block text-[11px] leading-5 text-white/50">{n.conversationSummary ? <>Asked: {n.conversationSummary.question}<br />Gaffer: {n.conversationSummary.answer}</> : ids.length > 1 ? "Open the conversation to read and reply." : n.body}</span>
    </button>)}</section>;
    })}{canLoadOlder && <button type="button" className={chatStyles.attentionItem} onClick={() => alertPages.loadMore(30)}>Load older alerts</button>}{loadingOlder && <p role="status" className="px-3 py-2 text-xs text-white/55">Loading older alerts…</p>}</div>}
  </div>;
}

export function RentalInbox({
  token,
  focusBookingId,
  focusAccountId,
  focusEmailThreadId,
  focusRevision = 0,
  focusEmail,
  focusEmailRevision = 0,
  onOpenAccountControl,
}: {
  token: string;
  focusBookingId?: string | null;
  focusAccountId?: string | null;
  focusEmailThreadId?: string | null;
  focusRevision?: number;
  focusEmail?: string | null;
  focusEmailRevision?: number;
  onOpenAccountControl?: (target: {accountId:string; email:string; bookingId?:string; controlId:string}) => void;
}) {
  const controlRoot = useRef<HTMLDivElement>(null);
  const [controlNotice, setControlNotice] = useState("");
  const [controlIntent, setControlIntent] = useState<{bookingId:string; selector:string | null; focusOnly?:boolean} | null>(null);
  const [stage, setStage] = useState(focusAccountId ? "general" : "all"),
    [search, setSearch] = useState(""),
    [selected, setSelected] = useState<string | null>(focusBookingId ?? focusAccountId ?? null);
  const [selectedEmail, setSelectedEmail] = useState<string | null>(null);
  const pendingEmailAddress = useRef<string | null>(null);
  const [forwardCopyStatus, setForwardCopyStatus] = useState("");
  const isEmailStage = stage === "emails";
  const isRentalStage = !isEmailStage && stage !== "general";
  const { data: emailInbox, failed: emailInboxFailed } = useOptionalConvexQuery(api.emailInbox.adminInbox, { token });
  const { data: gmailConnection, failed: gmailStatusFailed } = useOptionalConvexQuery(api.gmailConnection.status, isEmailStage ? { token } : "skip");
  const disconnectGmail = useAction(api.gmailConnection.disconnect);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailNotice, setGmailNotice] = useState("");
  const [gmailError, setGmailError] = useState("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("gmail");
    if (!result) return;
    const messages: Record<string, string> = {
      connected: "Business Gmail connected. New inbox messages will sync automatically.",
      "wrong-account": `Connect ${CONTACT_EMAIL} to continue.`,
      "consent-denied": "Google access was cancelled; Gmail was not connected.",
      "state-error": "The Google connection expired. Start the connection again.",
      "setup-error": "Gmail OAuth is not fully configured on the server.",
      "refresh-token-missing": "Google did not return an offline access grant. Reconnect and accept the requested access.",
      "token-error": "Google could not complete the authorization. Try connecting again.",
      "identity-error": "Google could not verify the account identity.",
      "gmail-profile-error": "Google authorized the account, but Gmail access could not be confirmed.",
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
  const openRenterConversation = useCallback((accountId: string, bookingId?: string, messageId?: string) => {
    pendingEmailAddress.current = null;
    setHistoryTarget(previous => messageId ? { id: messageId, conversationId: bookingId ?? accountId, revision: (previous?.revision ?? 0) + 1 } : null);
    setSearch("");
    setStage(bookingId ? "all" : "general");
    setSelectedEmail(null);
    setSelected(bookingId ?? accountId);
    setNavigationRevision(value => value + 1);
    window.history.replaceState(null, "", ownerConversationUrl(bookingId ? { bookingId } : { accountId }));
  }, []);
  useEffect(() => {
    if (historyTarget && selected !== historyTarget.conversationId) setHistoryTarget(null);
  }, [historyTarget, selected]);
  const emailPages = usePaginatedQuery(
    api.emailInbox.adminInboxPage,
    isEmailStage ? { token } : "skip",
    { initialNumItems: 50 },
  );
  const emailItems = emailInbox?.authorized ? emailPages.results : [];
  const emailUnread = emailInbox?.authorized
    ? emailInbox.items.reduce((count, thread) => count + (thread.rentalConversation ? 0 : thread.unreadOwner ?? 0), 0)
    : 0;
  const historySearch = usePaginatedQuery(
    api.rentalChat.searchOwnerMessageHistory,
    !isEmailStage && search.trim().length >= 2 ? { token, search: search.trim() } : "skip",
    { initialNumItems: 30 },
  );
  const rentals = usePaginatedQuery(
    api.rentalChat.adminPage,
    isRentalStage ? { token, stage: stage === "all" ? undefined : stage } : "skip",
    { initialNumItems: 50 },
  );
  const support = usePaginatedQuery(
    api.rentalChat.generalOwnerPage,
    stage === "general" ? { token } : "skip",
    { initialNumItems: 50 },
  );
  const {
    results: rows,
    status,
    loadMore,
  } = stage === "general" ? support : rentals;
  const { data: counts } = useOptionalConvexQuery(api.rentalChat.unreadBreakdown, { token, admin: true });
  const unread = (counts?.rentals ?? 0) + (counts?.general ?? 0);
  const acknowledge = useMutation(api.adminNotifications.acknowledge);
  const [pendingAttention,setPendingAttention]=useState<{id:any;ids:any[];target:string;general:boolean}|null>(null);
  const [attentionError,setAttentionError]=useState("");
  const [pendingEmailAttention,setPendingEmailAttention]=useState<{id:any;threadId:string}|null>(null);
  const emailAttention = useQuery(api.emailInbox.adminThread, pendingEmailAttention && selectedEmail === pendingEmailAttention.threadId && isEmailStage ? {token,threadId:pendingEmailAttention.threadId as any} : "skip");
  useEffect(() => {
    if (!pendingEmailAttention) return;
    const readiness = emailAlertReadiness(pendingEmailAttention, isEmailStage, selectedEmail, emailAttention);
    if (readiness === "waiting") return;
    if (readiness === "cancelled") { setPendingEmailAttention(null); return; }
    if (readiness === "unavailable") { setAttentionError("This email conversation is unavailable. The notification remains unread."); setPendingEmailAttention(null); return; }
    let current=true; void acknowledge({token,id:pendingEmailAttention.id}).then(() => { if(current)setPendingEmailAttention(null); }).catch(() => { if(current){setAttentionError("The email opened, but the notification could not be marked read.");setPendingEmailAttention(null);} });
    return () => { current=false; };
  }, [pendingEmailAttention,emailAttention,isEmailStage,selectedEmail,acknowledge,token]);
  const [navigationRevision,setNavigationRevision]=useState(0);
  const [ping, setPing] = useState(false);
  const previous = useRef<number | null>(null);
  const audio = useRef<AudioContext | null>(null);
  useEffect(() => {
    setPing(localStorage.getItem("dbc_chat_pings") === "true");
  }, []);
  useEffect(() => {
    if (focusEmailThreadId) {
      setSelected(null); setSelectedEmail(focusEmailThreadId); setStage("emails"); setSearch("");
    } else if (focusBookingId) {
      setSelected(focusBookingId);
      setSelectedEmail(null);
      setStage("all");
      setSearch("");
    } else if (focusAccountId) {
      setSelected(focusAccountId);
      setSelectedEmail(null);
      setStage("general");
      setSearch("");
    }
  }, [focusBookingId, focusAccountId, focusEmailThreadId, focusRevision]);
  useEffect(() => {
    const address = focusEmailRevision > 0 ? focusEmail?.trim() ?? "" : "";
    pendingEmailAddress.current = address.toLowerCase() || null;
    if (focusEmailRevision < 1) return;
    setStage("emails");
    setSearch(address);
    setSelected(null);
    setSelectedEmail(null);
  }, [focusEmail, focusEmailRevision]);
  useEffect(() => {
    const address = pendingEmailAddress.current;
    if (!isEmailStage || !address || selectedEmail) return;
    const match = emailItems.find(thread => thread.email.trim().toLowerCase() === address);
    if (!match) return;
    pendingEmailAddress.current = null;
    if (match.rentalConversation) {
      openRenterConversation(String(match.rentalConversation.accountId), String(match.rentalConversation.bookingId));
      return;
    }
    setSelectedEmail(String(match._id));
  }, [emailItems, isEmailStage, selectedEmail, focusEmail, focusEmailRevision, openRenterConversation]);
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
  const direct = useQuery(
    api.rentalChat.getConversation,
    selected && stage !== "general"
      ? { token, bookingId: selected as any, admin: true }
      : "skip",
  );
  const generalDirect = useQuery(api.rentalChat.getGeneralConversation,
    selected && stage === "general" ? { token, accountId: selected as any } : "skip");
  const selectedConversation=stage==="general"?generalDirect:direct;
  useEffect(()=>{
    if(!pendingAttention)return;
    if(selected!==pendingAttention.target || (stage==="general")!==pendingAttention.general){setPendingAttention(null);return;}
    if(selectedConversation===null){setAttentionError("This conversation is unavailable. The notification remains unread.");setPendingAttention(null);return;}
    if(selectedConversation?._id!==pendingAttention.target)return;
    let current=true;
    void Promise.all(pendingAttention.ids.map(id => acknowledge({token,id}))).then(()=>{
      if(current)setPendingAttention(null);
    }).catch(()=>{
      if(current){setAttentionError("The conversation opened, but the notification could not be marked read. Please retry.");setPendingAttention(null);}
    });
    return()=>{current=false;};
  },[pendingAttention,selected,stage,selectedConversation?._id,selectedConversation===null,acknowledge,token]);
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
  const emailSearch = search.trim().toLowerCase();
  const visibleEmails = emailItems
    .filter((thread) => !thread.rentalConversation && (!emailSearch || `${thread.email} ${thread.name ?? ""} ${thread.subject} ${thread.lastText}`.toLowerCase().includes(emailSearch)))
    .sort((a, b) => Number((b.unreadOwner ?? 0) > 0) - Number((a.unreadOwner ?? 0) > 0) || b.updatedAt - a.updatedAt);
  const linkedEmailMatches = emailSearch
    ? emailItems.filter(thread => thread.rentalConversation && `${thread.email} ${thread.name ?? ""} ${thread.subject} ${thread.lastText}`.toLowerCase().includes(emailSearch))
    : [];
  const focus = selected
      ? (rows.find((r) => r._id === selected) ?? (stage === "general" ? generalDirect : direct))
    : null;
  useEffect(() => {setControlIntent(null); setControlNotice("");}, [selected, stage]);
  useEffect(() => {
    if (!controlIntent || !focus || focus.status === "support" || String(focus._id) !== controlIntent.bookingId) return;
    const root = controlRoot.current;
    if (!root) return;
    let finished = false;
    const open = () => {
      if (!controlIntent.selector) {
        const group = root.querySelector<HTMLDetailsElement>('[data-testid="inbox-manage-rental"]');
        if (!group) return;
        finished = true;
        group.open = true;
        group.scrollIntoView({block:"center", behavior:"auto"});
        setControlIntent(null);
        return;
      }
      const button = root.querySelector<HTMLElement>(`[data-testid="${controlIntent.selector}"]`);
      if (!button || (button instanceof HTMLButtonElement && button.disabled)) return;
      finished = true;
      const activeControl = button.closest<HTMLElement>('[data-testid="owner-rental-tools"]')?.dataset.activeControl;
      if (activeControl && controlIntent.selector.startsWith("rental-action-") && activeControl !== controlIntent.selector) {
        setControlNotice("Finish or close the current rental form first.");
        setControlIntent(null);
        return;
      }
      for (let group = button.closest("details"); group && root.contains(group); group = group.parentElement?.closest("details") ?? null) group.open = true;
      if (controlIntent.focusOnly) {
        const focusTarget = button instanceof HTMLDetailsElement ? button.querySelector<HTMLElement>("summary") ?? button : button;
        focusTarget.focus();
      }
      else if (button.getAttribute("aria-expanded") !== "true") button.click();
      button.scrollIntoView({block:"center", behavior:"auto"});
      setControlIntent(null);
    };
    const observer = new MutationObserver(open);
    observer.observe(root, {childList:true, subtree:true, attributes:true, attributeFilter:["disabled"]});
    open();
    const timer = window.setTimeout(() => {if (!finished) {setControlNotice("That action is unavailable for this rental. Check its current status and open requests."); setControlIntent(null);}}, 5000);
    return () => {observer.disconnect(); window.clearTimeout(timer);};
  }, [controlIntent, focus?._id, focus?.status]);
  const [equipmentEnquiry, setEquipmentEnquiry] = useState<{bookingId: string; messageId: string; sequence: number} | null>(null);
  useEffect(() => setEquipmentEnquiry(null), [focus?._id, token]);
  function openInboxControl(control: AccountControl) {
    setControlNotice("");
    setControlIntent(null);
    if (!focus) return;
    if (control.section === "rentals" && control.view === "actions") {
      if (focus.status === "support") {setControlNotice("Select a rental conversation first."); return;}
      setControlIntent({bookingId:String(focus._id), selector:control.selector ?? null, focusOnly:control.focusOnly});
      return;
    }
    if (!focus.accountId || !focus.guestEmail || !onOpenAccountControl) {setControlNotice("A linked customer account is required for this control."); return;}
    onOpenAccountControl({accountId:String(focus.accountId), email:focus.guestEmail, bookingId:focus.status === "support" ? undefined : String(focus._id), controlId:control.id});
  }
  const selectedAny = isEmailStage ? !!selectedEmail : !!selected;
  function openMatchedAccountChat(accountId: string) {
    openRenterConversation(accountId);
  }
  function openAlert(alert: InboxAlert, ids: string[]) {
    if (alert.emailThreadId) {
      setAttentionError("");
      setSearch("");
      setStage("emails");
      setSelected(null);
      setSelectedEmail(alert.emailThreadId);
      setPendingEmailAttention({ id: alert._id, threadId: alert.emailThreadId });
      window.history.replaceState(null, "", ownerConversationUrl({ emailThreadId: alert.emailThreadId }));
      return;
    }
    const target = alert.bookingId ?? alert.accountId;
    if (!target) {
      void acknowledge({ token, id: alert._id }).catch(() => setAttentionError("The notification could not be marked read. Please retry."));
      return;
    }
    setAttentionError("");
    setSearch("");
    setStage(alert.bookingId ? "all" : "general");
    setSelected(target);
    setPendingAttention({ id: alert._id, ids, target, general: !alert.bookingId });
    setNavigationRevision(value => value + 1);
    window.history.replaceState(null, "", ownerConversationUrl(alert.bookingId ? { bookingId: alert.bookingId } : { accountId: alert.accountId }));
  }
  return (
    <section id="messages" className={chatStyles.inboxScreen}>
      <div className={chatStyles.inbox}>
        <aside className={chatStyles.directory} data-conversation-open={!!selected || !!selectedEmail} aria-label="Rental inbox navigation">
      <div className={chatStyles.inboxHeading}>
        <div>
          <h2 className="font-display text-xl font-semibold text-white">
            Messaging inbox
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <button
          aria-pressed={ping}
          onClick={() => {
            const enabled = !ping;
            setPing(enabled);
            localStorage.setItem("dbc_chat_pings", String(enabled));
            if (enabled) {
              audio.current ??= new AudioContext();
              void audio.current.resume();
            }
          }}
          className={`rounded-full border px-3 py-2 text-xs ${ping ? "border-accent-400/30 text-accent-300" : "border-white/10 text-white/45"}`}
        >
          {ping ? "Turn chat sound off" : "Turn chat sound on"}
        </button>
        </div>
      </div>
      <div className={chatStyles.tabs} role="group" aria-label="Message channels">
        {([
          ["all", "Rentals", counts?.rentals ?? 0],
          ["general", "Support", counts?.general ?? 0],
          ["emails", "Email", emailUnread],
        ] as const).map(([key, label, unreadCount]) => (
          <button
            key={key}
            aria-pressed={key === "all" ? isRentalStage : stage === key}
            aria-label={unreadCount > 0 ? `${label}, ${unreadCount} unread ${unreadCount === 1 ? "message" : "messages"}${key === "emails" ? " in recent threads" : ""}` : undefined}
            onClick={() => {
              if (stage === key) return;
              pendingEmailAddress.current = null;
              setStage(key);
              setSelected(null);
              setSelectedEmail(null);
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
            aria-label={isEmailStage ? "Search email conversations" : stage === "general" ? "Search support conversations" : "Search rental conversations"}
            value={search}
            onChange={(e) => { pendingEmailAddress.current = null; setSearch(e.target.value); }}
            maxLength={254}
            placeholder={isEmailStage ? "Search loaded emails" : "Name, kit or chat history…"}
            className={chatStyles.inboxSearch}
          />
      {isRentalStage && <label className={chatStyles.stageFilter}>
        <select aria-label="Filter rentals" value={stage} onChange={event => {
          setStage(event.target.value);
          setSelected(null);
          setSelectedEmail(null);
        }}>
          <option value="all">All rentals</option>
          <option value="unread">Unread rentals</option>
          {RENTAL_STAGES.map(rentalStage => <option key={rentalStage} value={rentalStage}>{RENTAL_STAGE_LABELS[rentalStage]}</option>)}
        </select>
      </label>}
      </div>
      <div className={chatStyles.inboxAuxiliary} aria-label="Inbox notices and checks" role="region" data-testid="admin-inbox-auxiliary">
        <AuxiliaryInboxBoundary key={`identity:${token}`} label="Identity checks">
          <RestrictedIdentityAlertFailures token={token} onOpen={bookingId => { setSearch(""); setStage("all"); setSelected(bookingId); setSelectedEmail(null); setNavigationRevision(value => value + 1); window.history.replaceState(null, "", ownerConversationUrl({ bookingId })); }} />
        </AuxiliaryInboxBoundary>
        <AuxiliaryInboxBoundary key={`refunds:${token}`} label="Refund checks">
          <OrphanPriceRefunds token={token} />
        </AuxiliaryInboxBoundary>
        <AuxiliaryInboxBoundary key={`alerts:${token}`} label="Inbox alerts">
          <InboxAttention token={token} pendingId={pendingAttention?.id} onOpen={openAlert} />
        </AuxiliaryInboxBoundary>
      {attentionError && <p role="alert" className="mt-2 text-xs leading-5 text-rose-200">{attentionError}</p>}
          {isEmailStage && (emailInbox?.authorized || gmailConnection?.authorized) && <details aria-label="Email routing status" className="group/email-settings mb-3 min-w-0 rounded-2xl border border-white/12 bg-gradient-to-br from-white/[0.055] to-white/[0.018] p-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-white/80">
              <span className="inline-flex min-w-0 items-center gap-2">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className="size-4 shrink-0 text-[#d7b49b]"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m5 7 7 6 7-6" strokeLinecap="round" strokeLinejoin="round"/></svg>
                Business email settings
              </span>
              <span className="inline-flex shrink-0 items-center gap-1">
                <span className={`max-w-28 rounded-full px-2 py-1 text-right text-[10px] ${emailInbox?.replyConfigured && !gmailConnection?.lastSyncError ? "bg-emerald-300/10 text-emerald-100" : "bg-amber-300/10 text-amber-100"}`}>{gmailConnection?.lastSyncError ? "Gmail sync paused" : emailInbox?.replyConfigured ? "Configured · test needed" : "Needs setup"}</span>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className="size-3.5 text-[#d7b49b] transition-transform group-open/email-settings:rotate-180 motion-reduce:transition-none"><path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round"/></svg>
              </span>
            </summary>
            <section aria-label="Gmail connection" data-testid="email-mailbox-connection" className="mt-3 min-w-0 rounded-xl border border-white/10 bg-black/15 p-3">
              <p className="text-xs font-medium text-white/85">Gmail mailbox</p>
              <p className="mt-1 break-all text-[11px] text-white/50">{gmailConnection?.connected ? gmailConnection.email : gmailConnection?.authorized ? "Gmail is disconnected." : "Gmail connection status is unavailable."}</p>
              {gmailConnection?.authorized && <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={gmailBusy || !gmailConnection.oauthConfigured} onClick={() => void connectBusinessGmail()} className="rounded-lg border border-[#d7b49b]/30 bg-[#d7b49b]/10 px-3 py-2 text-[11px] font-semibold text-[#f0cba9] disabled:cursor-not-allowed disabled:opacity-40">{gmailBusy ? "Working…" : gmailConnection.connected ? "Reconnect Gmail" : "Connect Gmail"}</button>
                {gmailConnection.connected && <button type="button" disabled={gmailBusy} onClick={() => void disconnectBusinessGmail()} className="rounded-lg border border-white/10 px-3 py-2 text-[11px] text-white/65 disabled:opacity-40">Disconnect Gmail</button>}
              </div>}
              {gmailConnection?.authorized && !gmailConnection.oauthConfigured && <p className="mt-2 text-[11px] text-amber-100/75">Gmail connection needs server setup.</p>}
              {gmailConnection?.lastSyncError && <p role="alert" className="mt-2 break-words text-[11px] leading-5 text-rose-200">Gmail sync paused. {gmailConnection.lastSyncError}</p>}
            </section>
            {emailInbox?.authorized && <p className="mt-3 text-[11px] text-white/50">{emailInbox.replyConfigured ? "Per-thread reply routing is configured. Live delivery still needs a test." : emailInbox.replySetupStatus === "missing_business_sender" ? "Business sender needs setup." : "Gaffer reply route needs setup."}</p>}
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
          {isEmailStage && gmailNotice && <p role="status" className="mb-2 px-2 text-[11px] leading-5 text-emerald-100/85">{gmailNotice}</p>}
          {isEmailStage && gmailError && <p role="alert" className="mb-2 px-2 text-[11px] leading-5 text-rose-200">{gmailError}</p>}
          {isEmailStage && <><GmailInboundTriage token={token} /><GmailSentTriage token={token} /></>}
      </div>
          <div className={chatStyles.conversationList}>
            {!isEmailStage && search.trim().length >= 2 && <section aria-label="Website message history results" className="space-y-2 pb-3">
              <p className="px-1 text-xs text-white/45">Website message history · all conversations</p>
              {historySearch.results.map(match => <button key={match.id} type="button"
                onClick={() => openRenterConversation(String(match.accountId), match.bookingId ? String(match.bookingId) : undefined, String(match.id))}
                className="w-full rounded-xl border border-white/10 bg-white/[.025] p-3 text-left hover:bg-white/[.06]">
                <span className="block truncate text-sm font-medium text-white/85">{match.name}</span>
                <span className="mt-1 block line-clamp-2 text-xs text-white/55">{match.snippet}</span>
                <span className="mt-1 block text-[10px] text-white/35">{match.bookingId ? "Rental chat" : "Account support"} · {emailDate(match.at)}</span>
              </button>)}
              {historySearch.status === "LoadingFirstPage" && <p className="px-1 text-xs text-white/35">Searching message history…</p>}
              {historySearch.status === "CanLoadMore" && <button type="button" onClick={() => historySearch.loadMore(30)} className="rounded-full border border-white/10 px-3 py-2 text-xs text-white/60">Show more matching messages</button>}
              {historySearch.status === "Exhausted" && !historySearch.results.length && <p className="px-1 text-xs text-white/35">No website messages found.</p>}
            </section>}
            {isEmailStage && (emailInboxFailed || gmailStatusFailed) && <p role="status" className="p-3 text-center text-xs text-amber-100/80">Email status unavailable.</p>}
            {isEmailStage && !emailInboxFailed && emailInbox === undefined && <p className="p-6 text-center text-sm text-white/35">Loading emails…</p>}
            {isEmailStage && emailInbox && !emailInbox.authorized && <p role="alert" className="p-6 text-center text-sm text-rose-100/60">Email inbox access is unavailable.</p>}
            {isEmailStage && emailInbox?.authorized && emailPages.status === "LoadingFirstPage" && <p className="p-6 text-center text-sm text-white/35">Loading emails…</p>}
            {isEmailStage && linkedEmailMatches.map((thread) => {
              const rental = thread.rentalConversation;
              if (!rental) return null;
              return <div
                key={`rental-email-${thread._id}`}
                className="w-full rounded-xl border border-emerald-300/15 bg-emerald-300/[0.035] p-3 text-left transition hover:border-emerald-300/30 hover:bg-emerald-300/[0.07]"
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium text-emerald-100/85"><span aria-hidden="true">↗</span> Email is in a rental conversation</span>
                <span className="mt-1 block truncate text-[11px] text-white/45">{thread.name || thread.email} · {thread.subject || "Rental email"}</span>
                <div className="mt-2 flex gap-2"><button type="button" onClick={() => openRenterConversation(String(rental.accountId), String(rental.bookingId))} className="rounded-lg border border-emerald-300/20 px-2 py-1 text-[10px] text-emerald-100/70">Open rental chat</button><button type="button" onClick={() => { setSelected(null); setSelectedEmail(thread._id); }} className="rounded-lg border border-white/15 px-2 py-1 text-[10px] text-white/70">View email history</button></div>
              </div>;
            })}
            {isEmailStage && visibleEmails.map((thread) => (
              <button
                key={thread._id}
                aria-current={selectedEmail === thread._id}
                onClick={() => { setSelected(null); setSelectedEmail(thread._id); }}
                className={`w-full rounded-2xl border p-3 text-left ${selectedEmail === thread._id ? "border-sky-300/35 bg-sky-300/[0.09]" : "border-sky-300/10 bg-sky-300/[0.025] hover:bg-sky-300/[0.06]"}`}
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300/20 bg-sky-300/[0.08] px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.12em] text-sky-100"><span aria-hidden="true">✉</span> Email</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {thread.status === "human_requested" && <span className="rounded-full border border-rose-300/25 bg-rose-300/[0.08] px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.1em] text-rose-100">Human requested · urgent</span>}
                    {thread.status === "closed" && <span className="rounded-full border border-emerald-300/25 bg-emerald-300/[0.08] px-2 py-1 text-[9px] font-semibold uppercase tracking-[0.1em] text-emerald-100">Resolved</span>}
                    {(thread.unreadOwner ?? 0) > 0 && <span className="rounded-full bg-sky-200 px-2 py-0.5 text-[10px] font-semibold text-slate-950">{thread.unreadOwner}</span>}
                  </div>
                </div>
                <p className="truncate text-sm font-medium text-white/85">{thread.name || thread.email}</p>
                <p className="mt-1 truncate text-xs text-sky-100/65">{thread.subject || "Customer email"}</p>
                <p className="mt-2 line-clamp-2 text-xs leading-5 text-white/45">{thread.lastText || "No message preview"}</p>
                <div className="mt-3 flex items-center justify-between gap-2 text-[10px] text-white/35">
                  <span>{thread.accountId ? "Renter profile linked" : "Email contact"}</span>
                  <time>{emailDate(thread.lastAt ?? thread.updatedAt)}</time>
                </div>
              </button>
            ))}
            {!isEmailStage && visible.map((r) => (
              <div key={r._id} className={chatStyles.directoryCard} data-selected={focus?._id === r._id}>
              <button
                aria-current={focus?._id === r._id}
                onClick={() => setSelected(r._id)}
                className={chatStyles.directoryCardButton}
              >
                <div className={chatStyles.directoryCardRow}>
                  <span className={chatStyles.directoryInitial} aria-hidden="true">{(r.name || r.guestEmail || "G").trim().charAt(0).toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white/90">
                      {r.name || r.guestEmail || "Guest renter"}
                    </p>
                    <p className="mt-1 truncate text-xs text-white/45">
                      {rentalTitle(r.items[0]?.title ?? "General support")}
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
                  <span>{r.status === "support" ? "Support" : rentalStageLabel(r)}</span>
                  <span>
                    {r.start ? rentalDate(r.start, r.end) : "Account support"}
                  </span>
                </div>
              </button>
              {!!r.items.length && <div className="mt-2"><CompactRentalImages items={r.items} /></div>}
              </div>
            ))}
            {!isEmailStage && status === "CanLoadMore" && (
              <button
                onClick={() => loadMore(50)}
                className="rounded-full border border-white/10 p-3 text-xs text-white/50"
              >
                Load older rentals
              </button>
            )}
            {isEmailStage && emailInbox?.authorized && emailPages.status === "CanLoadMore" && (
              <button
                type="button"
                onClick={() => emailPages.loadMore(50)}
                className="rounded-full border border-sky-300/15 p-3 text-xs text-sky-100/65 hover:bg-sky-300/[0.06]"
              >
                Load older emails
              </button>
            )}
            {isEmailStage && emailInbox?.authorized && !visibleEmails.length && !linkedEmailMatches.length && (
              <p className="p-6 text-center text-sm text-white/30">{emailSearch ? `No matches in loaded emails.${emailPages.status === "CanLoadMore" ? " Load older emails to search further." : ""}` : "No email conversations found."}</p>
            )}
            {!isEmailStage && !visible.length && !historySearch.results.length && status !== "LoadingFirstPage" && (
              <p className="p-6 text-center text-sm text-white/30">
                {search.trim() ? `No matches in loaded conversation previews.${status === "CanLoadMore" ? " Load older conversations to search further." : ""}` : stage === "unread" ? "No unread rental conversations." : "No conversations in this view."}
              </p>
            )}
          </div>
        </aside>
        <div className={`${chatStyles.inboxConversationPane} ${selectedAny ? "min-w-0" : "hidden min-w-0 lg:block"}`}>
          {selectedAny && <button
            onClick={() => {pendingEmailAddress.current=null;setSelected(null);setSelectedEmail(null);window.history.replaceState(null,"",ownerConversationUrl({}));}}
            className="mb-3 text-xs text-white/65 lg:hidden"
          >
            ← {isEmailStage ? "All emails" : isRentalStage ? "All rental conversations" : "All support chats"}
          </button>}
        {isEmailStage ? (
          selectedEmail ? <EmailConversationPanel token={token} threadId={selectedEmail} onOpenRenterChat={openRenterConversation} /> : (
            <div className="flex min-h-[450px] items-center justify-center rounded-3xl border border-sky-300/10 text-sm text-sky-100/35">Choose an email to read and reply.</div>
          )
        ) : focus ? (
          <div ref={controlRoot} className={chatStyles.inboxSelection}>
            <AccountControlSearch contextKey={`${focus._id}:${focus.status}`} notice={controlNotice} onSelect={openInboxControl} />
            {focus.status !== "support" && focus.accountId && <details className="mb-2 rounded-xl border border-white/10 bg-white/[.025] p-3 text-sm text-amber-100"><summary className="cursor-pointer">Ask Gaffer · private</summary><AdminGaffer key={`${focus.accountId}:${focus._id}`} token={token} accountId={String(focus.accountId)} bookingId={String(focus._id)} onOpenControl={openInboxControl}/></details>}
            <RentalConversation
              key={focus._id}
              token={token}
              admin
              renterDisplayName={focus.name || focus.guestEmail || "Guest renter"}
              openRevision={focusRevision+navigationRevision}
              historyTarget={historyTarget?.conversationId === String(focus._id) ? historyTarget : null}
              bookingId={focus.status === "support" ? undefined : focus._id}
              accountId={focus.accountId ?? undefined}
              title={rentalTitle(focus.items[0]?.title ?? "General support")}
              stage={focus.status}
              stageLabel={focus.status === "support" ? "Support" : rentalStageLabel(focus)}
              bookingSummary={{items: focus.items.map(item => ({ title: item.title, qty: item.qty, imageSources: item.imageSources?.length ? item.imageSources : item.heroImage ? [item.heroImage] : [] })), dates: focus.start ? rentalDate(focus.start, focus.end) : "Account support", count: focus.items.length, ...(focus.status !== "support" && focus.items.length ? {handover: `Collection / delivery: ${rentalHandoverLabel({lineItems:focus.items},"pickup")} · Return: ${rentalHandoverLabel({lineItems:focus.items},"return")} · London time`} : {})}}
              escalated={focus.escalated}
              onReviewEquipmentEnquiry={focus.status !== "support" ? messageId => {
                const control = accountControls.find(item => item.id === "add-item");
                if (!control) return;
                openInboxControl({ ...control, selector: undefined });
                setEquipmentEnquiry({ bookingId: String(focus._id), messageId, sequence: Date.now() });
              } : undefined}
              tools={
                focus.status !== "support" ? (
                  <><div className={chatStyles.rentalContext}><p className={chatStyles.contextStatus}>{rentalStageLabel(focus)}</p><h5>{rentalDate(focus.start, focus.end)}</h5><p className={chatStyles.contextKitCount}>{focus.items.length} {focus.items.length === 1 ? "listing" : "listings"} · shown in chat</p><p className={chatStyles.contextTotal}>Rental total <strong>{formatGbp(focus.total)}</strong></p></div>{"idVerifyStatus" in focus && focus.idVerifyStatus === "verified" && <PossibleRestrictedIdentityMatch token={token} bookingId={focus._id} onOpenAccount={openMatchedAccountChat} />}{focus.accountId && <details className={chatStyles.operationDetails}><summary>Verification documents</summary><AccountDocuments token={token} accountId={focus.accountId} verified={"idVerifyStatus" in focus && focus.idVerifyStatus === "verified"} verificationExpiresAt={"verificationReadinessExpiresAt" in focus ? focus.verificationReadinessExpiresAt : null} embedded /></details>}<details data-testid="inbox-manage-rental" className={chatStyles.operationDetails}><summary>Manage this rental</summary><RentalOrderTools key={focus._id} token={token} bookingId={focus._id} equipmentEnquiry={equipmentEnquiry && equipmentEnquiry.bookingId === String(focus._id) ? equipmentEnquiry : undefined} /><AdminDroneLicence key={`licence-${focus._id}`} token={token} bookingId={focus._id} /></details></>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="flex min-h-[450px] items-center justify-center rounded-3xl border border-white/[0.06] text-sm text-white/30">
            {selected ? (stage === "general" ? generalDirect : direct) === undefined ? "Opening conversation…" : "This conversation is unavailable. Choose another conversation." : "Choose a rental to start."}
          </div>
        )}
        </div>
      </div>
    </section>
  );
}
