"use client";
import { useEffect, useRef, useState } from "react";
import { usePaginatedQuery_experimental } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "./account/AccountProvider";
import chatStyles from "@/components/rentals/RentalConversation.module.css";
import { RentalConversation } from "./rentals/RentalConversation";
import { GafferIcon } from "./rentals/ChatIdentity";
import { rentalStageLabel } from "../../shared/rentalReadiness";
import { isPaidPendingVerificationBooking } from "../../shared/renterRentalActionGate";
import { RenterRentalTools } from "./rentals/RenterRentalTools";
import { SmartImage } from "./SmartImage";
import { ChatErrorBoundary } from "./rentals/ChatErrorBoundary";
import { canSwitchRenterConversation } from "@/lib/chatSwitchGuard";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { accountAccessDestination } from "../../shared/accountAccess";
import { withActionDeadline } from "@/lib/withActionDeadline";
import {
  rentalTitle,
  rentalDate,
  RENTAL_STAGE_LABELS,
} from "@/lib/rentalPresentation";
type RenterChatProps = {
  focusBookingId?: string | null;
  focusRevision?: number;
};

export function RenterChat(props: RenterChatProps) {
  const { token } = useAccount();
  // A session can change in another tab without unmounting the account page.
  // Do not carry that account's selected thread or recovery state into the next one.
  return <ChatErrorBoundary key={token ? `session:${token}` : "signed-out"}><RenterChatContent {...props} /></ChatErrorBoundary>;
}

function RentalChatAccountRecovery({ bookingId, signOut, openSupport }: {
  bookingId: string;
  signOut: () => Promise<boolean>;
  openSupport: () => void;
}) {
  const [state, setState] = useState<"idle" | "signing_out" | "superseded" | "failed">("idle");
  const inFlight = useRef(false);
  async function switchAccount() {
    if (inFlight.current) return;
    inFlight.current = true;
    setState("signing_out");
    try {
      if (!await withActionDeadline(signOut(), "Sign-out timed out")) {
        setState("superseded");
        return;
      }
      window.location.assign(accountAccessDestination(bookingId, "chat"));
    } catch {
      setState("failed");
    } finally {
      inFlight.current = false;
    }
  }
  return <section role="status" className="flex min-w-0 items-center justify-center p-4 text-center">
    <div className="w-full max-w-md rounded-3xl border border-white/15 bg-white/[.06] p-6 shadow-raised backdrop-blur-xl">
      <p className="text-base font-semibold text-white">This rental conversation isn’t available to this account.</p>
      <p className="mt-2 text-sm text-white/75">Sign in with your checkout email, or ask us for help.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button type="button" disabled={state === "signing_out"} onClick={() => void switchAccount()} className="min-h-11 rounded-xl bg-[#f0ce99] px-4 py-2 text-sm font-semibold text-[#21170e] hover:brightness-110 disabled:opacity-55">{state === "signing_out" ? "Signing out…" : "Switch account"}</button>
        <button type="button" disabled={state === "signing_out"} onClick={openSupport} className="min-h-11 rounded-xl border border-[#e5c18a]/45 px-4 py-2 text-sm font-semibold text-[#f8dfba] hover:bg-white/[.07] disabled:opacity-55">Open account support</button>
      </div>
      {state === "failed" && <p className="mt-3 text-sm text-white/75">Couldn’t sign out. Try switching accounts again.</p>}
      {state === "superseded" && <p className="mt-3 text-sm text-white/75">Your sign-in changed. This tab kept your more recent sign-in.</p>}
    </div>
  </section>;
}

function RenterChatContent({ focusBookingId, focusRevision }: RenterChatProps) {
  const { token, me, signOut } = useAccount();
  const [directoryReadAttempt, setDirectoryReadAttempt] = useState(0);
  const directory = usePaginatedQuery_experimental({
    query: api.rentalChat.minePage,
    args: token ? { token, ...(directoryReadAttempt ? { readAttempt: directoryReadAttempt } : {}) } : "skip",
    initialNumItems: 30,
  });
  const rows = directory.data ?? [];
  const previousDefault = useRef<{ token: string; bookingId: NonNullable<typeof directory.data>[number]["_id"] } | null>(null);
  const [selected, setSelected] = useState<string | null>(
    focusBookingId ?? null,
  );
  const [conversationRetry, setConversationRetry] = useState<{ scope: string; attempt: number } | null>(null);
  const defaultBooking = rows.find((row) => row.status === "active") ??
    rows.find((row) => row.status === "confirmed") ?? rows[0];
  const previousDefaultId = previousDefault.current?.token === token ? previousDefault.current?.bookingId : undefined;
  const bookingSelection = selected ?? defaultBooking?._id ?? (directory.status !== "success" ? previousDefaultId : undefined);
  useEffect(() => {
    if (directory.status === "success") previousDefault.current = token && defaultBooking ? { token, bookingId: defaultBooking._id } : null;
  }, [defaultBooking?._id, directory.status, token]);
  const hasBookingSelection = !!bookingSelection && bookingSelection !== "general";
  const bookingReadScope = token && hasBookingSelection ? JSON.stringify([token, bookingSelection]) : null;
  const readAttempt = conversationRetry && conversationRetry.scope === bookingReadScope ? conversationRetry.attempt : 0;
  const { data: direct, failed: conversationReadError } = useOptionalConvexQuery(
    api.rentalChat.getConversation,
    token && bookingSelection && bookingSelection !== "general"
      ? { token, bookingId: bookingSelection, ...(readAttempt ? { conversationReadAttempt: readAttempt } : {}) }
      : "skip",
  );
  const [unreadRetry, setUnreadRetry] = useState<{ token: string; attempt: number } | null>(null);
  const unreadReadAttempt = unreadRetry?.token === token ? unreadRetry?.attempt ?? 0 : 0;
  const { data: unread, failed: unreadReadError } = useOptionalConvexQuery(
    api.rentalChat.unreadBreakdown,
    token ? { token, ...(unreadReadAttempt ? { readAttempt: unreadReadAttempt } : {}) } : "skip",
  );
  const bookingReadTimedOut = useChatReadTimeout(
    bookingReadScope && direct === undefined && !conversationReadError ? JSON.stringify([bookingReadScope, readAttempt]) : null,
  );
  const unreadReadTimedOut = useChatReadTimeout(
    token && unread === undefined && !unreadReadError ? JSON.stringify([token, unreadReadAttempt]) : null,
  );
  const conversationReadFailed = conversationReadError || bookingReadTimedOut;
  const unreadReadFailed = unreadReadError || unreadReadTimedOut;
  const sidebar = useRef<HTMLElement>(null);
  const supportControl = useRef<HTMLButtonElement>(null);
  const bookingReadFocus = useRef<string | null>(null);
  const retryFocus = useRef<{ unread: string | null; directory: boolean }>({ unread: null, directory: false });
  const [paginationFocused, setPaginationFocused] = useState(false);
  const focus = hasBookingSelection ? direct : null;
  const approvalStart = focus?.idVerifiedAt;
  const approvalEnd = focus?.verificationReadinessExpiresAt;
  const verificationApproval = me?.idVerified && typeof approvalStart === "number" &&
    typeof approvalEnd === "number" && approvalEnd > approvalStart &&
    me.verificationValidUntil === approvalEnd ? { approvedAt: approvalStart, expiresAt: approvalEnd } : undefined;
  const currentConversation = useRef<string>(focus?._id ?? "general");
  currentConversation.current = hasBookingSelection ? bookingSelection : "general";
  function selectConversation(bookingId: string) {
    if (bookingId === currentConversation.current || !canSwitchRenterConversation()) return false;
    bookingReadFocus.current = null;
    setSelected(bookingId);
    return true;
  }
  function openSupportFromRecovery() {
    if (selectConversation("general")) supportControl.current?.focus();
  }
  useEffect(() => {
    if (focusBookingId) selectConversation(focusBookingId);
  }, [focusBookingId, focusRevision]);
  useEffect(() => {
    const openConversation = (event: Event) => {
      const bookingId = (event as CustomEvent<{ bookingId?: string }>).detail?.bookingId;
      selectConversation(bookingId || "general");
    };
    window.addEventListener("dbc:open-rental-chat", openConversation);
    return () => window.removeEventListener("dbc:open-rental-chat", openConversation);
  }, []);
  useEffect(() => {
    const scroll = () => {
      const button = sidebar.current?.querySelector<HTMLElement>(
        '[aria-current="true"]',
      );
      const panel = sidebar.current;
      if (button && panel && window.innerWidth < 1024) {
        const panelBounds = panel.getBoundingClientRect();
        const buttonBounds = button.getBoundingClientRect();
        // Keep the entire selected conversation visible. The support shortcut
        // scrolls with the directory so it cannot cover other conversations.
        const left = buttonBounds.left < panelBounds.left ? buttonBounds.left - panelBounds.left - 10
          : buttonBounds.right > panelBounds.right ? buttonBounds.right - panelBounds.right + 10 : 0;
        panel.scrollTo({
          left: panel.scrollLeft + left,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        });
      }
    };
    scroll();
    const observer = new ResizeObserver(scroll);
    if (sidebar.current) observer.observe(sidebar.current);
    return () => observer.disconnect();
  }, [focus?._id, selected]);
  useEffect(() => {
    if (unread === undefined || !token || retryFocus.current.unread !== token) return;
    retryFocus.current.unread = null;
    if (document.activeElement === document.body) supportControl.current?.focus();
  }, [token, unread]);
  useEffect(() => {
    if (directory.status !== "success" || !retryFocus.current.directory) return;
    retryFocus.current.directory = false;
    if (document.activeElement !== document.body) return;
    const selectedControl = sidebar.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
    (selectedControl ?? supportControl.current)?.focus();
  }, [directory.status]);
  useEffect(() => {
    if (!bookingReadScope || bookingReadFocus.current !== bookingReadScope || direct === undefined) return;
    bookingReadFocus.current = null;
    if (document.activeElement !== document.body) return;
    const selectedControl = sidebar.current?.querySelector<HTMLButtonElement>('button[aria-current="true"]');
    (selectedControl ?? supportControl.current)?.focus();
  }, [bookingReadScope, direct]);
  if (!token) return null;
  const directoryLoading = directory.status === "pending" && directory.data === undefined;
  const loadingMore = directory.status === "pending" && directory.data !== undefined;
  const showEndOfDirectory = directory.status === "success" && !directory.canLoadMore && paginationFocused;
  const conversationLoading = (hasBookingSelection && direct === undefined && !conversationReadFailed) || (!bookingSelection && directoryLoading);
  const visibleRows = focus && !rows.some((row) => row._id === focus._id)
    ? [focus, ...rows]
    : rows;
  const unavailable = hasBookingSelection && direct === null;
  const retryingBooking = hasBookingSelection && !!readAttempt && direct === undefined && !conversationReadFailed;
  function revealKeyboardFocusedThread(button: HTMLButtonElement) {
    const panel = sidebar.current;
    if (!panel || !button.matches(":focus-visible") || window.innerWidth >= 1024) return;
    const panelBounds = panel.getBoundingClientRect();
    const buttonBounds = button.getBoundingClientRect();
    const visibleLeft = panelBounds.left + 8;
    if (buttonBounds.left >= visibleLeft - 1 && buttonBounds.right <= panelBounds.right + 1) return;
    panel.scrollTo({ left: Math.max(0, panel.scrollLeft + buttonBounds.left - visibleLeft), behavior: "instant" });
  }
  return (
    <div className={`${chatStyles.inbox} ${chatStyles.renterInbox}`} data-renter-support={focus ? "false" : "true"}>
      <aside ref={sidebar} aria-label="Your conversations" className={`${chatStyles.directory} ${chatStyles.renterDirectory} flex gap-2 overflow-x-auto lg:flex-col`}>
        <h2 className="hidden px-2 pb-2 text-xs uppercase tracking-[.2em] text-white/35 lg:block">
          Conversations
        </h2>
        <button
          ref={supportControl}
          aria-current={selected === "general" || (!conversationLoading && !selected && !focus)}
          onFocus={event => {
            const button = event.currentTarget;
            requestAnimationFrame(() => { if (document.activeElement === button) revealKeyboardFocusedThread(button); });
          }}
          onClick={() => selectConversation("general")}
          className={`${chatStyles.renterThread} ${chatStyles.renterSupportShortcut}`}
        >
          <span className={chatStyles.renterThreadIcon}><GafferIcon className="h-6 w-6" /></span>
          <span className={chatStyles.renterThreadCopy}><strong>General conversation</strong><small>Chats, emails and help in one place</small></span>
          {(unread?.general ?? 0) > 0 && (
            <span className={chatStyles.renterUnread} aria-label={`${unread!.general} unread ${unread!.general === 1 ? "message" : "messages"}`}>
              {unread!.general}
            </span>
          )}
        </button>
        {visibleRows.map((r) => (
          <button
            key={r._id}
            aria-current={focus?._id === r._id}
            onFocus={event => {
              const button = event.currentTarget;
              // Let the browser finish scrolling the focus target before clearing the sticky shortcut.
              requestAnimationFrame(() => { if (document.activeElement === button) revealKeyboardFocusedThread(button); });
            }}
            onClick={() => selectConversation(r._id)}
            className={chatStyles.renterThread}
          >
            <span className={`${chatStyles.renterThreadIcon} ${chatStyles.renterThreadPhoto}`} aria-hidden="true">
              <SmartImage fit="contain"
                src={r.items[0]?.heroImage}
                fallbackSources={r.items[0]?.imageSources}
                alt=""
                className="h-full w-full"
              />
            </span>
            <span className={chatStyles.renterThreadCopy}>
              <strong>
                {rentalTitle(r.items[0]?.title ?? "Rental")}
              </strong>
              <small>
                {RENTAL_STAGE_LABELS[r.status]} · {rentalDate(r.start, r.end)}
              </small>
            </span>
            {r.unreadRenter > 0 && (
              <span className={chatStyles.renterUnread} aria-label={`${r.unreadRenter} unread ${r.unreadRenter === 1 ? "message" : "messages"}`}>
                {r.unreadRenter}
              </span>
            )}
          </button>
        ))}
        {directoryLoading && <p className="hidden px-2 py-2 text-xs text-white/55 lg:block">Loading rental conversations…</p>}
        {(unreadReadFailed || (unreadReadAttempt > 0 && unread === undefined)) && <button
          type="button"
          data-testid="renter-unread-retry"
          aria-disabled={!unreadReadFailed}
          onClick={(event) => {
            if (!token || !unreadReadFailed) return;
            retryFocus.current.unread = document.activeElement === event.currentTarget ? token : null;
            setUnreadRetry({ token, attempt: unreadReadAttempt + 1 });
          }}
          className={`${chatStyles.loadMoreConversations} min-h-11 shrink-0 rounded-2xl border border-[#e5c18a]/25 px-3 text-xs font-semibold text-[#f0d2ac] [scroll-snap-align:start] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65`}
        >{unreadReadFailed ? "Retry unread count" : "Checking unread count…"}</button>}
        {(directory.status === "error" || (directoryReadAttempt > 0 && directoryLoading)) && <button
          type="button"
          data-testid="renter-directory-read-retry"
          aria-disabled={directoryLoading}
          onClick={(event) => {
            if (directoryLoading) return;
            retryFocus.current.directory = document.activeElement === event.currentTarget;
            setDirectoryReadAttempt(attempt => attempt + 1);
          }}
          className={`${chatStyles.loadMoreConversations} min-h-11 shrink-0 rounded-2xl border border-[#e5c18a]/25 px-3 text-xs font-semibold text-[#f0d2ac] [scroll-snap-align:start] focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65`}
        >{directoryLoading ? "Loading rental conversations…" : "Retry rental conversations"}</button>}
        {(directory.canLoadMore || loadingMore || showEndOfDirectory) && (
          <button
            aria-disabled={!directory.canLoadMore}
            onClick={(event) => {
              if (!directory.canLoadMore) return;
              setPaginationFocused(document.activeElement === event.currentTarget);
              directory.loadMore(30);
            }}
            onFocus={(event) => {
              setPaginationFocused(true);
              event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
            }}
            onBlur={() => setPaginationFocused(false)}
            className={`${chatStyles.loadMoreConversations} min-h-11 shrink-0 rounded-2xl border border-[#e5c18a]/25 bg-white/[.035] px-4 py-3 text-xs font-semibold text-[#f0d2ac] transition-colors [scroll-snap-align:start] hover:border-[#e5c18a]/50 hover:bg-white/[.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 motion-reduce:transition-none`}
          >
            {loadingMore ? "Loading older conversations…" : showEndOfDirectory ? "All conversations loaded" : "Older rental conversations"}
          </button>
        )}
        <span aria-live="polite" className="sr-only">{loadingMore ? "Loading older rental conversations…" : showEndOfDirectory ? "All rental conversations loaded." : ""}</span>
      </aside>
      {(conversationReadFailed || retryingBooking) && bookingReadScope ? <section className="flex min-w-0 items-center justify-center p-4 text-center">
        <div className="w-full max-w-md rounded-3xl border border-white/15 bg-white/[.06] p-6 shadow-raised backdrop-blur-xl">
          <p role="status" className="text-base font-semibold text-white">{retryingBooking ? "Checking this rental conversation…" : "Couldn’t load this rental conversation."}</p>
          <button type="button" data-testid="renter-chat-booking-retry" aria-disabled={retryingBooking} onClick={event => {
            if (retryingBooking) return;
            bookingReadFocus.current = document.activeElement === event.currentTarget ? bookingReadScope : null;
            setConversationRetry({ scope: bookingReadScope, attempt: readAttempt + 1 });
          }} className="mt-4 min-h-11 rounded-xl border border-[#e5c18a]/45 bg-[#dba96d]/[.07] px-4 py-2 text-sm font-semibold text-[#f8dfba] hover:bg-[#dba96d]/[.13] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{retryingBooking ? "Checking rental chat…" : "Retry rental chat"}</button>
        </div>
      </section> : conversationLoading ? <p role="status" className="m-auto p-4 text-sm text-white/60">Loading your conversation…</p>
        : unavailable ? <RentalChatAccountRecovery key={JSON.stringify([token, bookingSelection])} bookingId={bookingSelection!} signOut={signOut} openSupport={openSupportFromRecovery} /> : <RentalConversation
        renterWorkspace
        key={focus?._id ?? "general"}
        token={token}
        accountId={me?._id}
        bookingId={focus?._id}
        title={
          focus
            ? rentalTitle(focus.items[0]?.title ?? "Rental")
            : "General conversation"
        }
        stage={focus?.status ?? "Support"}
        returnStatementAvailable={focus?.status === "returned" && focus.hasReturnStatement}
        stageLabel={focus ? rentalStageLabel(focus) : "General"}
        verificationWindowClosed={focus?.verificationWindowClosed}
        verificationProviderChecking={focus?.diditProviderPendingRevision != null || focus?.verificationRetryPending === true}
        paidPendingVerification={!focus?.stockReviewPending && isPaidPendingVerificationBooking(focus)}
        verificationApproval={verificationApproval}
        bookingSummary={focus ? {dates: rentalDate(focus.start, focus.end), count: focus.items.length, items: focus.items.map((item,index) => ({ index, listingId: item.listingId, title: item.title, qty: item.qty, imageSources: item.imageSources?.length ? item.imageSources : item.heroImage ? [item.heroImage] : [] }))} : undefined}
        handoverDetails={focus?.handoverDetails ?? undefined}
        laterPickupStatus={focus?.laterPickupStatus}
        escalated={focus?.escalated}
        tools={focus ? <RenterRentalTools token={token} bookingId={focus._id} embeddedInDialog /> : undefined}
      />}
    </div>
  );
}
