"use client";
import { useEffect, useRef, useState } from "react";
import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "./account/AccountProvider";
import chatStyles from "@/components/rentals/RentalConversation.module.css";
import { RentalConversation } from "./rentals/RentalConversation";
import { GafferIcon } from "./rentals/ChatIdentity";
import { rentalStageLabel } from "../../shared/rentalReadiness";
import { RenterRentalTools } from "./rentals/RenterRentalTools";
import { SmartImage } from "./SmartImage";
import { ChatErrorBoundary } from "./rentals/ChatErrorBoundary";
import { canSwitchRenterConversation } from "@/lib/chatSwitchGuard";
import {
  rentalTitle,
  rentalDate,
  RENTAL_STAGE_LABELS,
} from "@/lib/rentalPresentation";
type RenterChatProps = {
  focusBookingId?: string | null;
};

export function RenterChat(props: RenterChatProps) {
  return <ChatErrorBoundary><RenterChatContent {...props} /></ChatErrorBoundary>;
}

function RenterChatContent({ focusBookingId }: RenterChatProps) {
  const { token, me } = useAccount();
  const {
    results: rows,
    status,
    loadMore,
  } = usePaginatedQuery(api.rentalChat.minePage, token ? { token } : "skip", {
    initialNumItems: 30,
  });
  const [selected, setSelected] = useState<string | null>(
    focusBookingId ?? null,
  );
  const direct = useQuery(
    api.rentalChat.getConversation,
    token && selected && selected !== "general"
      ? { token, bookingId: selected as any }
      : "skip",
  );
  const unread = useQuery(
    api.rentalChat.unreadBreakdown,
    token ? { token } : "skip",
  );
  const sidebar = useRef<HTMLElement>(null);
  const focus =
    selected === "general"
      ? null
      : selected
        ? (rows.find((r) => r._id === selected) ?? direct)
        : (rows.find((r) => r.status === "active") ??
          rows.find((r) => r.status === "confirmed") ??
          rows[0]);
  const approvalStart = focus?.idVerifiedAt;
  const approvalEnd = focus?.verificationReadinessExpiresAt;
  const verificationApproval = me?.idVerified && typeof approvalStart === "number" &&
    typeof approvalEnd === "number" && approvalEnd > approvalStart &&
    me.verificationValidUntil === approvalEnd ? { approvedAt: approvalStart, expiresAt: approvalEnd } : undefined;
  const currentConversation = useRef<string>(focus?._id ?? "general");
  currentConversation.current = focus?._id ?? (selected && selected !== "general" ? selected : "general");
  function selectConversation(bookingId: string) {
    if (bookingId === currentConversation.current) return;
    if (!canSwitchRenterConversation()) return;
    setSelected(bookingId);
  }
  useEffect(() => {
    if (focusBookingId) selectConversation(focusBookingId);
  }, [focusBookingId]);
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
      if (button && panel && window.innerWidth < 1024)
        panel.scrollTo({
          left:
            panel.scrollLeft +
            button.getBoundingClientRect().left -
            panel.getBoundingClientRect().left,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        });
    };
    scroll();
    const observer = new ResizeObserver(scroll);
    if (sidebar.current) observer.observe(sidebar.current);
    return () => observer.disconnect();
  }, [focus?._id, selected]);
  if (!token) return null;
  if (
    status === "LoadingFirstPage" ||
    (selected &&
      selected !== "general" &&
      direct === undefined &&
      !rows.some((r) => r._id === selected))
  )
    return <p className="text-sm text-white/40">Loading your conversations…</p>;
  const visibleRows = focus && !rows.some((row) => row._id === focus._id)
    ? [focus, ...rows]
    : rows;
  const unavailable = selected && selected !== "general" && direct === null && !rows.some(row => row._id === selected);
  return (
    <div className={`${chatStyles.inbox} ${chatStyles.renterInbox}`} data-renter-support={focus ? "false" : "true"}>
      <aside ref={sidebar} aria-label="Your conversations" className={`${chatStyles.directory} ${chatStyles.renterDirectory} flex gap-2 overflow-x-auto lg:flex-col`}>
        <h2 className="hidden px-2 pb-2 text-xs uppercase tracking-[.2em] text-white/35 lg:block">
          Conversations
        </h2>
        <button
          aria-current={selected === "general" || (!selected && !focus)}
          onClick={() => selectConversation("general")}
          className={chatStyles.renterThread}
        >
          <span className={chatStyles.renterThreadIcon}><GafferIcon className="h-6 w-6" /></span>
          <span className={chatStyles.renterThreadCopy}><strong>Account support</strong><small>Questions and help</small></span>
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
            onClick={() => selectConversation(r._id)}
            className={chatStyles.renterThread}
          >
            <span className={chatStyles.renterThreadIcon}>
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
        {status === "CanLoadMore" && (
          <button
            onClick={() => loadMore(30)}
            onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
            className="min-h-11 shrink-0 rounded-2xl border border-[#e5c18a]/25 bg-white/[.035] px-4 py-3 text-xs font-semibold text-[#f0d2ac] transition-colors [scroll-snap-align:start] hover:border-[#e5c18a]/50 hover:bg-white/[.07] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100 motion-reduce:transition-none"
          >
            Older rental conversations
          </button>
        )}
      </aside>
      {unavailable ? <section role="status" className="flex min-w-0 items-center justify-center p-4 text-center">
        <div className="w-full max-w-md rounded-3xl border border-white/15 bg-white/[.06] p-6 shadow-xl backdrop-blur-xl">
          <p className="text-base font-semibold text-white">This rental conversation isn’t available to this account.</p>
          <p className="mt-2 text-sm text-white/75">Sign in with your checkout email, or ask us for help.</p>
          <button type="button" onClick={() => selectConversation("general")} className="mt-5 min-h-11 rounded-xl border border-[#e5c18a]/45 px-4 py-2 text-sm font-semibold text-[#f8dfba] hover:bg-white/[.07]">Open account support</button>
        </div>
      </section> : <RentalConversation
        renterWorkspace
        key={focus?._id ?? "general"}
        token={token}
        accountId={me?._id}
        bookingId={focus?._id}
        title={
          focus
            ? rentalTitle(focus.items[0]?.title ?? "Rental")
            : "General support"
        }
        stage={focus?.status ?? "Support"}
        stageLabel={focus ? rentalStageLabel(focus) : "Support"}
        verificationWindowClosed={focus?.verificationWindowClosed}
        verificationApproval={verificationApproval}
        bookingSummary={focus ? {dates: rentalDate(focus.start, focus.end), count: focus.items.length, items: focus.items.map((item,index) => ({ index, title: item.title, qty: item.qty, imageSources: item.imageSources?.length ? item.imageSources : item.heroImage ? [item.heroImage] : [] }))} : undefined}
        handoverDetails={focus?.handoverDetails ?? undefined}
        laterPickupStatus={focus?.laterPickupStatus}
        escalated={focus?.escalated}
        tools={focus ? <RenterRentalTools token={token} bookingId={focus._id} embeddedInDialog /> : undefined}
      />}
    </div>
  );
}
