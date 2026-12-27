"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { isNotificationWorkerMessage } from "@/lib/isNotificationWorkerMessage";
import { api } from "@cvx/_generated/api";
import { SiteHeader } from "@/components/SiteHeader";
import { ReferralCampaignAdmin } from "@/components/admin/ReferralCampaignAdmin";
import { StoryPrizeAdmin } from "@/components/admin/StoryPrizeAdmin";
import { CreatorsAdmin } from "@/components/admin/CreatorsAdmin";
import { FilmFundAdmin } from "@/components/admin/FilmFundAdmin";
import { FilmFundChallengeAdmin } from "@/components/admin/FilmFundChallengeAdmin";
import { AdminGafferCalls } from "@/components/admin/GafferCalls";
import { RentalInbox } from "@/components/admin/RentalInbox";
import { CustomerConversations } from "@/components/admin/CustomerConversations";
import { AdminRentalCards } from "@/components/admin/RentalCards";
import { RentalWorkspace } from "@/components/admin/RentalWorkspace";
import { NotificationSettings } from "@/components/admin/NotificationSettings";
import { OwnerNotificationBell } from "@/components/admin/OwnerNotificationBell";
import { AccountAdmin } from "@/components/admin/AccountAdmin";
import { MarketingListingsAdmin } from "@/components/admin/MarketingListingsAdmin";
import { HolidayHoursAdmin } from "@/components/admin/HolidayHoursAdmin";
import { CatalogAdmin } from "@/components/admin/CatalogAdmin";
import { ClientErrorsPanel } from "@/components/admin/ClientErrorsPanel";
import { ownerRentalWorkspaceUrl, parseOwnerConversationUrl, parseOwnerRentalWorkspaceUrl, type RentalWorkspaceAction } from "../../../shared/ownerConversationRoute";
import { ManagementShell } from "@/components/management/ManagementShell";
import { AdminInvoiceLibrary } from "@/components/management/AdminInvoiceLibrary";
import { AdminRentalCalendar } from "@/components/management/AdminRentalCalendar";
import { AdminInsights } from "@/components/admin/AdminInsights";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { AdminGafferDirectory } from "@/components/admin/AdminGafferDirectory";

function canReplyToOtherRequest(email: string, routedTo?: string | null) {
  const normalized = email.trim().toLowerCase();
  if (routedTo?.startsWith("voice-") && normalized === "voice@dbcinemarentals.com") return false;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized);
}

export default function AdminPage() {
  const [documentsOpen, setDocumentsOpen] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [tab, setTab] = useState<
    "overview" | "bookings" | "insights" | "inbox" | "settings" | "promotions" | "accounts"
  >("overview");
  const [promotionSection, setPromotionSection] = useState<"campaigns" | "fund" | "challenge" | "stories" | "vouchers" | "creators">("campaigns");
  const [customerSection, setCustomerSection] = useState<"customers" | "invoices">("customers");
  const [accountControlFocus, setAccountControlFocus] = useState<{accountId:string; email:string; bookingId?:string; controlId:string} | null>(null);
  const [controlGuideQuery, setControlGuideQuery] = useState("");
  const [calendarView, setCalendarView] = useState<{ initialMonth?: number } | null>(null);
  const [dashboardReviewRequested, setDashboardReviewRequested] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [requestMessageId, setRequestMessageId] = useState<string | null>(null);
  const [supportAccountId, setSupportAccountId] = useState<string | null>(null);
  const [emailThreadId, setEmailThreadId] = useState<string | null>(null);
  const [emailMessageId, setEmailMessageId] = useState<string | null>(null);
  const [conversationNavigation, setConversationNavigation] = useState(0);
  const [focusEmailAddress, setFocusEmailAddress] = useState<string | null>(null);
  const [focusEmailBookingId, setFocusEmailBookingId] = useState<string | null>(null);
  const [emailNavigation, setEmailNavigation] = useState(0);
  const [rentalAction, setRentalAction] = useState<RentalWorkspaceAction>();
  const [detailId, setDetailId] = useState<string | null>(null);

  useEffect(() => {
    if (tab === "inbox" && dashboardReviewRequested) setDashboardReviewRequested(false);
  }, [tab, dashboardReviewRequested]);

  useEffect(() => {
    setToken(localStorage.getItem("dbc_admin"));
    const open = (href: string) => {
      const workspace = parseOwnerRentalWorkspaceUrl(href, window.location.origin);
      if (workspace) {
        setRentalAction(workspace.action);
        setDetailId(workspace.bookingId);
        setTab("bookings");
        return;
      }
      const route = parseOwnerConversationUrl(href, window.location.origin);
      if (!route?.openMessages) return;
      setFocusEmailAddress(null);
      setEmailNavigation(0);
      setConversationId(route.bookingId);
      setRequestMessageId(route.requestMessageId);
      setSupportAccountId(route.accountId);
      setEmailThreadId(route.emailThreadId);
      setEmailMessageId(route.emailMessageId);
      setConversationNavigation(value => value + 1);
      setDetailId(null);
      setRentalAction(undefined);
      setTab("inbox");
    };
    const fromLocation = () => { if (["#marketing", "#settings"].includes(window.location.hash)) setTab("settings"); else if (window.location.hash === "#invoices") {setCustomerSection("invoices");setTab("accounts");} else if (["#fund", "#stories", "#promotions"].includes(window.location.hash)) {setPromotionSection(window.location.hash === "#fund" ? "fund" : window.location.hash === "#stories" ? "stories" : "campaigns");setTab("promotions");} else if(window.location.hash === "#calendar") {setCalendarView({});setTab("overview");} else if(window.location.hash === "#reports") setTab("overview"); else if(window.location.hash === "#enquiries") {setFocusEmailAddress(null);setEmailNavigation(value => value + 1);setTab("inbox");} else open(window.location.href); };
    const fromPush = (event: MessageEvent) => {
      // Only the controlling notification worker may redirect the admin UI.
      // Other tabs can send window messages with the same type and URL.
      if (!isNotificationWorkerMessage(event.source, navigator.serviceWorker?.controller) ||
          event.data?.type !== "dbc:open-owner-conversation" || typeof event.data.url !== "string") return;
      if (parseOwnerRentalWorkspaceUrl(event.data.url, window.location.origin)) {
        window.history.replaceState(null, "", event.data.url);
        open(event.data.url);
        return;
      }
      const route = parseOwnerConversationUrl(event.data.url, window.location.origin);
      if (!route?.openMessages) return;
      window.history.replaceState(null, "", route.href);
      open(route.href);
    };
    fromLocation();
    window.addEventListener("hashchange", fromLocation);
    window.addEventListener("popstate", fromLocation);
    navigator.serviceWorker?.addEventListener("message", fromPush);
    return () => {
      window.removeEventListener("hashchange", fromLocation);
      window.removeEventListener("popstate", fromLocation);
      navigator.serviceWorker?.removeEventListener("message", fromPush);
    };
  }, []);

  const authed=useQuery(api.bookings.adminAuthorized,token?{token}:"skip");
  const adminDataArgs = token && authed === true ? { token } : "skip";
  const { data: chatUnread } = useOptionalConvexQuery(
    api.rentalChat.unreadBreakdown,
    adminDataArgs === "skip" ? "skip" : { ...adminDataArgs, admin: true },
  );
  const rentalUnread = (chatUnread?.rentals ?? 0) + (chatUnread?.general ?? 0);
  const { data: contacts } = useOptionalConvexQuery(api.contact.adminList, adminDataArgs);
  const { data: adminEmailThreads } = useOptionalConvexQuery(api.emailInbox.adminInbox, adminDataArgs);
  const emailUnread = adminEmailThreads?.authorized
    ? adminEmailThreads.items.reduce((total, thread) => total + (thread.rentalConversation ? 0 : thread.unreadOwner ?? 0), 0)
    : 0;
  const { data: attention = [] } = useOptionalConvexQuery(api.adminNotifications.latest,
    adminDataArgs === "skip" || tab !== "overview" ? "skip" : { ...adminDataArgs, operational: true });
  const operationalAlertCount = attention.length;
  const openLegacyEnquiry = useMutation(api.contact.openCentralThread);
  const attemptedLegacyEnquiries = useRef(new Set<string>());
  const legacyMigrationRunning = useRef(false);
  const [legacyMigrationPass, setLegacyMigrationPass] = useState(0);
  const [legacyMigrationFailed, setLegacyMigrationFailed] = useState(false);
  const [otherRequestError, setOtherRequestError] = useState("");
  useEffect(() => {
    if (authed !== true || !token || !contacts?.items.length || legacyMigrationRunning.current) return;
    const adminToken = token;
    // Only untagged historical contact emails (plus orphaned rows already
    // marked as central-email) should be auto-imported. Crew, collective and
    // voice submissions have their own workflows and must remain there until
    // an admin chooses to open an email conversation for them.
    const pending = contacts.items.filter(row =>
      (row.routedTo == null || row.routedTo === "central-email") &&
      !attemptedLegacyEnquiries.current.has(String(row._id)),
    );
    if (!pending.length) return;
    legacyMigrationRunning.current = true;
    void (async () => {
      try {
        for (const row of pending) {
          const id = String(row._id);
          attemptedLegacyEnquiries.current.add(id);
          try { await openLegacyEnquiry({ token: adminToken, id: row._id }); }
          catch (error) {
            console.error("[admin-email] legacy enquiry migration failed", id, error);
            setLegacyMigrationFailed(true);
          }
        }
      } finally {
        legacyMigrationRunning.current = false;
        setLegacyMigrationPass(value => value + 1);
      }
    })();
  }, [authed, contacts, legacyMigrationPass, openLegacyEnquiry, token]);


  function save() {
    localStorage.setItem("dbc_admin", input);
    setToken(input);
  }
  function openRentalWorkspace(id: string) {
    setRentalAction(undefined);
    setDetailId(id);
    setTab("bookings");
  }
  function openRentalControl(target: {bookingId:string;action:RentalWorkspaceAction}) {
    setRentalAction(target.action);
    setDetailId(target.bookingId);
    setTab("bookings");
    window.history.replaceState(null, "", ownerRentalWorkspaceUrl(target.bookingId, target.action));
  }
  function lock() {
    localStorage.removeItem("dbc_admin");
    setToken(null);
    setInput("");
  }

  async function openOtherRequestInEmail(row: NonNullable<typeof contacts>["items"][number]) {
    setOtherRequestError("");
    if (!canReplyToOtherRequest(row.email, row.routedTo)) {
      setOtherRequestError("This request has no renter email address to reply to.");
      return;
    }
    try {
      await openLegacyEnquiry({ token: token!, id: row._id });
      setConversationId(null);
      setRequestMessageId(null);
      setSupportAccountId(null);
      setEmailThreadId(null);
      setEmailMessageId(null);
      setFocusEmailAddress(row.email);
      setEmailNavigation(value => value + 1);
      window.history.replaceState(null, "", `${window.location.pathname}#messages`);
    } catch (error) {
      console.error("[admin-email] request conversation migration failed", String(row._id), error);
      setOtherRequestError("Could not open this as an email conversation. Check the reply address and try again.");
    }
  }

  if (!token || authed === false) {
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-sm px-6 py-24">
          <h1 className="font-display text-2xl font-bold text-white/90">
            Admin
          </h1>
          <p className="mt-2 text-sm text-white/40">
            Enter the admin passcode.
          </p>
          <input
            type="password"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Passcode"
            className="mt-4 w-full rounded-lg bg-white/[0.04] px-4 py-2.5 text-sm text-white/80 outline-none"
          />
          <button
            onClick={save}
            className="mt-3 w-full rounded-full bg-accent-500 py-2.5 font-medium text-white hover:bg-accent-600"
          >
            Enter
          </button>
          {authed === false && (
            <p className="mt-3 text-center text-xs text-red-300">
              Wrong passcode.
            </p>
          )}
        </main>
      </>
    );
  }

  if (authed !== true) {
    return <main role="status" className="mx-auto max-w-sm px-6 py-24 text-sm text-white/60">Checking admin access…</main>;
  }

  const otherRequests = (contacts?.items ?? []).filter(row =>
    row.routedTo != null && row.routedTo !== "central-email" && row.routedTo !== "contact-form",
  );

  return (
    <ManagementShell screenOverride={tab === "accounts" && documentsOpen ? "documents" : undefined} breadcrumb={tab === "accounts" && documentsOpen ? <><button type="button" onClick={() => setDocumentsOpen(null)}>Customers</button><i aria-hidden="true">/</i><strong aria-current="page">{documentsOpen}</strong></> : undefined} role="admin" name="DB Cinema team" title={tab === "accounts" && documentsOpen ? "Documents & verification" : { overview: "Dashboard", bookings: "Rentals", insights: "Insights & Demand", inbox: "Messages", accounts: "Customers & members", promotions: "Promotional actions", settings: "Settings" }[tab]} subtitle={tab === "accounts" && documentsOpen ? "Securely saved documents linked to this customer and their rentals." : "Manage rentals, accounts and equipment operations."}
      active={tab} nav={[
        { key: "overview", label: "Dashboard", icon: "dashboard" },
        { key: "bookings", label: "Rentals", icon: "rentals" },
        { key: "accounts", label: "Customers & members", icon: "people" },
        { key: "inbox", label: "Messages", icon: "messages", badge: rentalUnread + emailUnread },
        { key: "insights", label: "Insights", icon: "reports" },
        { key: "promotions", label: "Promotional actions", icon: "people" },
        { key: "settings", label: "Settings", icon: "settings" },
      ]} onNavigate={key => {setDocumentsOpen(null);setAccountControlFocus(null);setControlGuideQuery("");setTab(key as typeof tab);window.history.replaceState(null, "", window.location.pathname);}}

      actions={<>{tab !== "settings" && <OwnerNotificationBell token={token} />}<a href="/admin/reviews" className="rounded-lg border border-white/15 px-3 py-2 text-[10px] text-white/65 hover:border-[#d4a574]/40 hover:text-white/85">Renter reviews</a><button onClick={lock} className="rounded-lg border border-white/15 px-3 py-2 text-[10px] text-white/65">Lock</button></>}>

        {tab === "overview" && (
          <div>
            <AdminDashboard token={token} unread={rentalUnread} alerts={operationalAlertCount}
              onRental={openRentalWorkspace} onRentals={() => setTab("bookings")}
              onCalendar={initialMonth => setCalendarView({initialMonth})} onMessages={() => {setDashboardReviewRequested(false);setTab("inbox");}} onReviewQueue={() => {setDashboardReviewRequested(true);setTab("inbox");}} onReports={() => setTab("insights")} onInventory={() => setTab("settings")} />
            <AdminGafferDirectory token={token} onOpenRental={openRentalWorkspace} onOpenCustomers={query => {
              setControlGuideQuery(query);
              setAccountControlFocus(null);
              setDocumentsOpen(null);
              setCustomerSection("customers");
              setTab("accounts");
            }} />
            {calendarView && <section className="admin-tool-panel" aria-label="Detailed rental calendar">
              <header>
                <h2>Rental calendar</h2>
                <button onClick={() => setCalendarView(null)}>Close calendar ×</button>
              </header>
              <AdminRentalCalendar token={token} initialMonth={calendarView.initialMonth} onOpenRental={openRentalWorkspace}/>
            </section>}
            <section className="admin-tool-panel" aria-label="Gaffer calls"><AdminGafferCalls token={token}/></section>
          </div>
        )}

        {tab === "inbox" && <>
          <CustomerConversations token={token} onOpen={target => {
            setFocusEmailAddress(null); setEmailNavigation(0); setRequestMessageId(null); setEmailMessageId(null);
            if (target.kind === "email") { setConversationId(null); setSupportAccountId(null); setEmailThreadId(target.threadId); }
            else { setEmailThreadId(null); setConversationId(target.bookingId ?? null); setSupportAccountId(target.bookingId ? null : target.accountId); }
            setConversationNavigation(value => value + 1);
            requestAnimationFrame(() => document.getElementById("messages")?.scrollIntoView({ behavior: "smooth", block: "start" }));
          }} />
          {legacyMigrationFailed && <div role="status" data-management-notice className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/15 bg-amber-200/[.04] px-3 py-2 text-xs text-amber-100/75"><span>An older email could not be moved into Messages.</span><button type="button" onClick={() => { attemptedLegacyEnquiries.current.clear(); setLegacyMigrationFailed(false); setLegacyMigrationPass(value => value + 1); }} className="rounded-lg border border-amber-100/20 px-2.5 py-1.5 text-[10px] text-amber-50 hover:bg-amber-100/[.06]">Retry import</button></div>}
          {otherRequests.length > 0 && <details className="group mt-3 rounded-2xl border border-white/[.08] bg-white/[.02] p-3" data-testid="admin-other-requests">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-md text-xs font-medium text-white/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200"><span>Other requests</span><span className="flex items-center gap-2"><span className="rounded-full bg-white/[.07] px-2 py-0.5 text-[10px] text-white/55">{otherRequests.length}</span><svg aria-hidden="true" viewBox="0 0 16 16" className="h-4 w-4 text-white/55 transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m4 6 4 4 4-4"/></svg></span></summary>
              <div className="mt-3 space-y-2">
                {otherRequests.map(row => {
                  const canReply = canReplyToOtherRequest(row.email, row.routedTo);
                  return <article key={row._id} className="rounded-xl border border-white/[.07] bg-black/15 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-white/80">{row.name || row.email}</p>
                      <p className="mt-1 truncate text-[10px] text-white/40">{row.routedTo === "crew" ? "Crew application" : row.routedTo === "collective" ? "Community request" : row.routedTo?.startsWith("voice-") ? "Voice follow-up" : "Other request"} · {canReply ? row.email : "No renter email supplied"}</p>
                    </div>
                    {canReply ? <button type="button" onClick={() => { void openOtherRequestInEmail(row); }} className="shrink-0 rounded-lg border border-sky-200/20 px-2.5 py-1.5 text-[10px] text-sky-100/80 hover:bg-sky-200/[.06]">Open conversation</button> : <span className="shrink-0 rounded-lg border border-white/[.07] px-2.5 py-1.5 text-[10px] text-white/35">No email to reply to</span>}
                  </div>
                  <p className="mt-2 line-clamp-2 break-words text-[11px] leading-5 text-white/50">{row.message}</p>
                </article>;
                })}
              </div>
              {otherRequestError && <p role="status" className="mt-2 text-[10px] leading-4 text-amber-100/70">{otherRequestError}</p>}
            </details>}
          <RentalInbox token={token} initiallyOpenReviewQueue={dashboardReviewRequested} focusBookingId={conversationId} focusRequestMessageId={requestMessageId} focusAccountId={supportAccountId} focusEmailThreadId={emailThreadId} focusEmailMessageId={emailMessageId} focusRevision={conversationNavigation} focusEmail={focusEmailAddress} focusEmailBookingId={focusEmailBookingId} focusEmailRevision={emailNavigation} onOpenRentalControl={openRentalControl} onOpenAccountControl={target => {setAccountControlFocus(target); setCustomerSection("customers"); setDocumentsOpen(null); setTab("accounts");}} />
        </>}
        {tab === "insights" && <AdminInsights token={token} onInventory={() => setTab("settings")} />}



        {tab === "bookings" && !detailId && (
          <AdminRentalCards
            token={token}
            onChat={(id) => {
              setEmailThreadId(null);
              setEmailMessageId(null);
              setFocusEmailAddress(null);
              setEmailNavigation(0);
              setConversationId(id);
              setRequestMessageId(null);
              setSupportAccountId(null);
              setConversationNavigation(value => value + 1);
              setTab("inbox");
            }}
            onDetails={openRentalWorkspace}
          />
        )}
        {tab === "bookings" && detailId && (
          <RentalWorkspace
            key={detailId}
            token={token}
            bookingId={detailId}
            initialAction={rentalAction}
            onOpenAccountDocuments={target => {
              setAccountControlFocus(target);
              setCustomerSection("customers");
              setDocumentsOpen(null);
              setDetailId(null);
              setTab("accounts");
            }}
            onClose={() => setDetailId(null)}
            onChat={() => {
              setEmailThreadId(null);
              setEmailMessageId(null);
              setFocusEmailAddress(null);
              setEmailNavigation(0);
              setConversationId(detailId);
              setRequestMessageId(null);
              setSupportAccountId(null);
              setConversationNavigation(value => value + 1);
              setTab("inbox");
            }}
          />
        )}


        {tab === "promotions" && <div className="admin-section-tabs" role="group" aria-label="Promotional actions"><button aria-pressed={promotionSection === "campaigns"} onClick={() => setPromotionSection("campaigns")}>Campaigns & referrals</button><button aria-pressed={promotionSection === "vouchers"} onClick={() => setPromotionSection("vouchers")}>Discounts voucher</button><button aria-pressed={promotionSection === "fund"} onClick={() => setPromotionSection("fund")}>Film Fund</button><button aria-pressed={promotionSection === "challenge"} onClick={() => setPromotionSection("challenge")}>Film Fund Challenge</button><button aria-pressed={promotionSection === "stories"} onClick={() => setPromotionSection("stories")}>Story Prize</button><button aria-pressed={promotionSection === "creators"} onClick={() => setPromotionSection("creators")}>Creators</button></div>}
        {tab === "promotions" && promotionSection === "fund" && <FilmFundAdmin token={token}/>}
        {tab === "promotions" && promotionSection === "challenge" && <FilmFundChallengeAdmin token={token}/>}
        {tab === "promotions" && promotionSection === "vouchers" && <div className="admin-tool-panel"><AdminPromos token={token}/><p>DB10OFF · 10% off the first order per account. Cannot combine with other discounts.</p></div>}
        {tab === "promotions" && promotionSection === "campaigns" && <div className="admin-tool-panel"><ReferralCampaignAdmin token={token}/></div>}
        {tab === "accounts" && !documentsOpen && <div className="admin-section-tabs" role="group" aria-label="Customer pages"><button aria-pressed={customerSection === "customers"} onClick={() => setCustomerSection("customers")}>Customers & members</button><button aria-pressed={customerSection === "invoices"} onClick={() => setCustomerSection("invoices")}>Invoices & PDFs</button></div>}
        {tab === "accounts" && customerSection === "invoices" && <AdminInvoiceLibrary token={token}/>}
        {tab === "accounts" && customerSection === "customers" && <AccountAdmin token={token} initialControlFocus={accountControlFocus} initialControlQuery={controlGuideQuery} onDocumentsChange={setDocumentsOpen} onRental={openRentalWorkspace} onEmail={(email, bookingId) => { setEmailThreadId(null); setEmailMessageId(null); setFocusEmailAddress(email); setFocusEmailBookingId(bookingId ?? null); setEmailNavigation(value => value + 1); setConversationId(null); setRequestMessageId(null); setSupportAccountId(null); setTab("inbox"); window.history.replaceState(null, "", `${window.location.pathname}#messages`); }} onConversation={(accountId, bookingId) => { setEmailThreadId(null); setEmailMessageId(null); setFocusEmailAddress(null); setFocusEmailBookingId(null); setEmailNavigation(0); setConversationId(bookingId); setRequestMessageId(null); setSupportAccountId(bookingId ? null : accountId); setConversationNavigation(v => v + 1);setTab("inbox"); }} />}

        {tab === "promotions" && promotionSection === "stories" && <StoryPrizeAdmin token={token}/>}
        {tab === "promotions" && promotionSection === "creators" && <div className="admin-tool-panel"><CreatorsAdmin token={token}/></div>}


        {tab === "settings" && (
          <div className="mt-6 space-y-4">
            <NotificationSettings token={token} />
            <HolidayHoursAdmin token={token} />
            <CatalogAdmin token={token} />
            <ClientErrorsPanel token={token} />
            <MarketingListingsAdmin token={token} />
            <AdminSettings token={token} />
            {[
              ["Community", <AdminCollective key="collective" token={token} />],

            ].map(([label, content]) => (
              <details
                key={String(label)}
                className="rounded-3xl border border-white/[0.07] bg-[#141414] p-5"
              >
                <summary className="cursor-pointer text-sm text-white/75">
                  {label}
                </summary>
                {content}
              </details>
            ))}
          </div>
        )}
    </ManagementShell>
  );
}

function AdminSettings({ token }: { token: string }) {
  const res = useQuery(api.settings.adminGet, { token });
  const update = useMutation(api.settings.adminUpdate);
  const [f, setF] = useState<any>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (res && (res as any).authorized) setF((res as any).config);
  }, [res]);
  if (!res || !(res as any).authorized || !f) return null;

  const field =
    "w-full rounded-xl bg-white/[0.04] px-4 py-3 text-sm text-white/80 outline-none";
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await update({
        token,
        deliveryMarginPct: Number(f.deliveryMarginPct),
        deliveryMaxKm: Number(f.deliveryMaxKm),
        openingHours: f.openingHours,
        acceptingOrders: f.acceptingOrders,
        googleReviewUrl: f.googleReviewUrl ?? "",
        businessAddress: f.businessAddress ?? "",
        businessPhone: f.businessPhone ?? "",
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (e: any) {
      setError(e.message ?? "Settings could not be saved.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-2">
      <h2 className="font-display text-lg font-semibold text-white/80">
        Settings
      </h2>
      <details className="mt-4 rounded-2xl border border-white/10 bg-[#181a19] p-4">
        <summary className="cursor-pointer text-sm font-medium text-white/85">Rental checkout readiness</summary>
        <p className="mt-2 text-xs text-white/60">Configuration checks only. Provider delivery and stock acknowledgement require separate end-to-end verification.</p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {((res as any).launchChecks ?? []).map((check: { key: string; label: string; ready: boolean }) => (
            <li key={check.key} className="flex min-w-0 items-center justify-between gap-3 rounded-lg bg-white/[0.04] px-3 py-2 text-xs">
              <span className="min-w-0 text-white/75">{check.label}</span>
              <span className={check.ready ? "text-emerald-300" : "text-amber-300"}>{check.ready ? "Configured" : "Needs attention"}</span>
            </li>
          ))}
        </ul>
      </details>
      <div className="mt-4 grid gap-5 rounded-3xl border border-white/[0.07] bg-[#141414] p-6 sm:grid-cols-2 text-sm">
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Delivery margin %
          <input
            className={field}
            type="number"
            value={f.deliveryMarginPct}
            onChange={(e) => setF({ ...f, deliveryMarginPct: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Max delivery distance (km)
          <input
            className={field}
            type="number"
            value={f.deliveryMaxKm}
            onChange={(e) => setF({ ...f, deliveryMaxKm: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Opening hours
          <input
            className={field}
            value={f.openingHours}
            onChange={(e) => setF({ ...f, openingHours: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Accepting orders
          <input
            type="checkbox"
            className="accent-accent-500 h-4 w-4"
            checked={f.acceptingOrders}
            onChange={(e) => setF({ ...f, acceptingOrders: e.target.checked })}
          />
        </label>
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Google review link
          <input
            className={field}
            placeholder="https://g.page/r/…/review"
            value={f.googleReviewUrl ?? ""}
            onChange={(e) => setF({ ...f, googleReviewUrl: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Business address
          <textarea
            className={field}
            placeholder="Enter the company address"
            rows={5}
            value={f.businessAddress ?? ""}
            onChange={(e) => setF({ ...f, businessAddress: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-2 text-xs text-white/50">
          Business phone
          <input
            className={field}
            placeholder="+44 20 …"
            value={f.businessPhone ?? ""}
            onChange={(e) => setF({ ...f, businessPhone: e.target.value })}
          />
        </label>
        {error && (
          <p role="alert" className="text-xs text-rose-300 sm:col-span-2">
            {error}
          </p>
        )}
        <button
          disabled={busy}
          onClick={save}
          className="w-fit rounded-full bg-accent-500 px-5 py-2 text-sm font-medium text-white hover:bg-accent-600"
        >
          {busy ? "Saving…" : saved ? "Saved" : "Save settings"}
        </button>
      </div>
    </section>
  );
}

function AdminPromos({ token }: { token: string }) {
  const res = useQuery(api.promo.adminList, { token });
  const create = useMutation(api.promo.adminCreate);
  const toggle = useMutation(api.promo.adminToggle);
  const [code, setCode] = useState("");
  const [type, setType] = useState<"percent" | "fixed">("percent");
  const [value, setValue] = useState("15");
  const [err, setErr] = useState<string | null>(null);
  if (!res || !(res as any).authorized) return null;

  async function add() {
    setErr(null);
    try {
      await create({ token, code, type, value: Number(value) });
      setCode("");
    } catch (e: any) {
      setErr(e?.message ?? "Failed");
    }
  }
  return (
    <section className="mt-10">
      <h2 className="font-display text-lg font-semibold text-white/80">
        Promo codes
      </h2>
      <div className="mt-3 flex flex-col gap-2">
        {(res as any).items.map((p: any) => (
          <div key={p._id} className="rounded-xl glass px-4 py-2 text-sm">
          <div
            className="flex items-center justify-between"
          >
            <span className="font-mono uppercase text-white/80">{p.code}</span>
            <span className="text-white/50">
              {p.type === "percent" ? `${p.value}%` : `£${p.value}`} · used{" "}
              {p.usedCount}
            </span>
            <button
              onClick={() => toggle({ token, id: p._id })}
              className={`rounded-full px-3 py-1 text-xs ${p.active ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-white/40"}`}
            >
              {p.active ? "active" : "inactive"}
            </button>
          </div>
          {p.source === "creator_affiliate" && (
            <div className="mt-2 border-t border-white/10 pt-2 text-xs text-white/55">
              <p>
                Creator affiliate · owner {p.creatorHandle ? `@${p.creatorHandle}` : "unknown"}
                {p.creatorName ? ` · ${p.creatorName}` : ""}
                {p.creatorEmail ? ` · ${p.creatorEmail}` : ""}
              </p>
              <p className="mt-1">
                used {p.usedCount ?? 0} / {p.maxUses ?? 10} · {p.status ?? (p.active ? "Active" : "Inactive")}
                {p.endedAt ? ` · ended ${new Date(p.endedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London" })}` : ""}
                {typeof p.attributedRevenue === "number" ? ` · attributed revenue £${p.attributedRevenue}` : ""}
              </p>
              {p.redemptions?.length > 0 && (
                <ul className="mt-1 space-y-0.5">
                  {p.redemptions.map((r: any, i: number) => (
                    <li key={`${p._id}-${i}`}>
                      {r.email} · {new Date(r.at).toLocaleString("en-GB", { timeZone: "Europe/London" })} · {r.state}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-2 rounded-2xl glass p-4">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="CODE"
          className="rounded-lg bg-white/[0.04] px-3 py-2 text-sm uppercase text-white/80 outline-none"
        />
        <select
          value={type}
          onChange={(e) => setType(e.target.value as any)}
          className="rounded-lg bg-white/[0.04] px-3 py-2 text-sm text-white/80 outline-none [color-scheme:dark]"
        >
          <option value="percent">%</option>
          <option value="fixed">£</option>
        </select>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          type="number"
          className="w-20 rounded-lg bg-white/[0.04] px-3 py-2 text-sm text-white/80 outline-none"
        />
        <button
          onClick={add}
          className="rounded-full bg-accent-500 px-4 py-2 text-sm font-medium text-white hover:bg-accent-600"
        >
          Add code
        </button>
        {err && <span className="text-xs text-red-300">{err}</span>}
      </div>
    </section>
  );
}

function AdminCollective({ token }: { token: string }) {
  const res = useQuery(api.collective.adminList, { token });
  const review = useMutation(api.collective.review);
  const setIdVerified = useMutation(api.collective.setIdVerified);
  const setActive = useMutation(api.collective.setActive);
  const [busy, setBusy] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [edit, setEdit] = useState<any>(null);
  if (!res || !(res as any).authorized) return null;
  const items = (res as any).items as any[];
  const pending = items.filter((i) => i.status === "pending").length;

  function startEdit(a: any) {
    setEditId(a._id);
    setEdit({
      roleLabel: a.roleLabel ?? "",
      firstName: a.firstName ?? "",
      years: a.years ?? "",
      age: a.age ?? "",
      tagline: a.tagline ?? "",
      skills: (a.skills ?? []).join(", "),
      rateHourly: a.rateHourly ?? "",
      rateHalfDay: a.rateHalfDay ?? "",
      rateDay: a.rateDay ?? "",
    });
  }
  const numOpt = (v: any) => (String(v).trim() ? Number(v) : undefined);

  async function act(a: any, action: "approve" | "reject", withEdits: boolean) {
    setBusy(a._id + action);
    try {
      const edits =
        withEdits && edit
          ? {
              roleLabel: edit.roleLabel || undefined,
              firstName: edit.firstName || undefined,
              years: numOpt(edit.years),
              age: numOpt(edit.age),
              tagline: edit.tagline || undefined,
              skills: edit.skills
                ? edit.skills
                    .split(",")
                    .map((s: string) => s.trim())
                    .filter(Boolean)
                : undefined,
              rateHourly: numOpt(edit.rateHourly),
              rateHalfDay: numOpt(edit.rateHalfDay),
              rateDay: numOpt(edit.rateDay),
            }
          : undefined;
      await review({ token, id: a._id, action, edits });
      setEditId(null);
      setEdit(null);
    } catch (e: any) {
      alert(e?.message ?? "Failed");
    } finally {
      setBusy(null);
    }
  }

  async function toggleActive(a: any) {
    // grantActive predates this feature for old approvals — undefined reads as active
    const currentlyActive = a.grantActive !== false;
    setBusy(a._id + "active");
    try {
      await setActive({ token, id: a._id, active: !currentlyActive });
    } catch (e: any) {
      alert(e?.message ?? "Failed");
    } finally {
      setBusy(null);
    }
  }

  const ei =
    "rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-xs text-white/80 outline-none";

  return (
    <section className="mt-10">
      <h2 className="font-display text-lg font-semibold text-white/80">
        Creative Collective{" "}
        <span className="text-white/40">({pending} pending)</span>
      </h2>
      <div className="mt-3 flex flex-col gap-3">
        {items.length === 0 && (
          <div className="text-sm text-white/30">No applications yet.</div>
        )}
        {items.map((a) => (
          <div
            key={a._id}
            className={`rounded-2xl glass p-4 ${a.status !== "pending" ? "opacity-60" : ""}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <span
                  className={`rounded px-2 py-0.5 text-[10px] uppercase tracking-wide ${
                    a.kind === "gear-provider"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-accent-500/20 text-accent-300"
                  }`}
                >
                  {a.kind === "gear-provider"
                    ? "Gear provider"
                    : "Professional"}
                </span>
                <span className="ml-2 text-sm text-white/80">{a.fullName}</span>
                <span className="ml-2 text-xs text-white/40">
                  {a.email}
                  {a.phone ? ` · ${a.phone}` : ""}
                </span>
              </div>
              <span
                className={`rounded px-2 py-0.5 text-[10px] uppercase ${
                  a.status === "pending"
                    ? "bg-white/10 text-white/60"
                    : a.status === "approved"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-red-500/20 text-red-300"
                }`}
              >
                {a.status}
              </span>
            </div>

            <div className="mt-2 text-xs leading-relaxed text-white/50">
              {a.kind === "professional" ? (
                <>
                  <div>
                    <b className="text-white/70">{a.roleLabel || a.role}</b> ·{" "}
                    {a.firstName} · {a.age ? `${a.age} · ` : ""}
                    {a.years ?? "?"}y
                  </div>
                  {a.tagline && <div className="mt-1">{a.tagline}</div>}
                  {a.skills?.length > 0 && (
                    <div className="mt-1">Skills: {a.skills.join(", ")}</div>
                  )}
                  <div className="mt-1">
                    Rates: hr {a.rateHourly ?? "—"} / half{" "}
                    {a.rateHalfDay ?? "—"} / day {a.rateDay ?? "—"}
                  </div>
                  {a.portfolio && (
                    <div className="mt-1">Portfolio: {a.portfolio}</div>
                  )}
                </>
              ) : (
                <>
                  <div>Gear: {a.gearList}</div>
                  {a.gearValue && (
                    <div className="mt-1">Approx value: {a.gearValue}</div>
                  )}
                  <div className="mt-1">
                    Terms:{" "}
                    {a.agreementAccepted
                      ? "✓ 60/40 + custody accepted"
                      : "✗ not accepted"}
                  </div>
                </>
              )}
              {a.notes && (
                <div className="mt-1 text-white/40">Notes: {a.notes}</div>
              )}
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={
                    a.termsAgreed ? "text-emerald-300" : "text-red-300"
                  }
                >
                  {a.termsAgreed ? "✓ terms agreed" : "✗ terms"}
                </span>
                <span className="text-white/20">·</span>
                <span
                  className={
                    a.bankProvided ? "text-emerald-300" : "text-amber-300"
                  }
                >
                  {a.bankProvided
                    ? `bank ${a.bankSortCode ?? ""} ••${(a.bankAccountNumber ?? "").slice(-4)}`
                    : "no bank yet"}
                </span>
                <span className="text-white/20">·</span>
                <span
                  className={
                    a.idStatus === "verified"
                      ? "text-emerald-300"
                      : a.idStatus === "submitted"
                        ? "text-amber-300"
                        : "text-white/40"
                  }
                >
                  ID: {a.idStatus ?? "none"}
                </span>
                {a.idUrl && (
                  <a
                    href={a.idUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent-300 hover:underline"
                  >
                    view ID
                  </a>
                )}
                {a.idStatus === "submitted" && (
                  <button
                    onClick={() =>
                      setIdVerified({ token, id: a._id, verified: true })
                    }
                    className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/30"
                  >
                    mark ID verified
                  </button>
                )}
              </div>
            </div>

            {/* inline edit (professionals) */}
            {editId === a._id && a.kind === "professional" && (
              <div className="mt-3 grid gap-2 rounded-xl border border-white/10 bg-white/[0.02] p-3 sm:grid-cols-2">
                <input
                  className={ei}
                  value={edit.roleLabel}
                  onChange={(e) =>
                    setEdit({ ...edit, roleLabel: e.target.value })
                  }
                  placeholder="Role label"
                />
                <input
                  className={ei}
                  value={edit.firstName}
                  onChange={(e) =>
                    setEdit({ ...edit, firstName: e.target.value })
                  }
                  placeholder="Display name"
                />
                <input
                  className={`${ei} sm:col-span-2`}
                  value={edit.tagline}
                  onChange={(e) =>
                    setEdit({ ...edit, tagline: e.target.value })
                  }
                  placeholder="Tagline"
                />
                <input
                  className={`${ei} sm:col-span-2`}
                  value={edit.skills}
                  onChange={(e) => setEdit({ ...edit, skills: e.target.value })}
                  placeholder="Skills (comma separated)"
                />
                <input
                  className={ei}
                  type="number"
                  value={edit.years}
                  onChange={(e) => setEdit({ ...edit, years: e.target.value })}
                  placeholder="Years"
                />
                <input
                  className={ei}
                  type="number"
                  value={edit.age}
                  onChange={(e) => setEdit({ ...edit, age: e.target.value })}
                  placeholder="Age"
                />
                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <input
                    className={ei}
                    type="number"
                    value={edit.rateHourly}
                    onChange={(e) =>
                      setEdit({ ...edit, rateHourly: e.target.value })
                    }
                    placeholder="Hourly"
                  />
                  <input
                    className={ei}
                    type="number"
                    value={edit.rateHalfDay}
                    onChange={(e) =>
                      setEdit({ ...edit, rateHalfDay: e.target.value })
                    }
                    placeholder="Half"
                  />
                  <input
                    className={ei}
                    type="number"
                    value={edit.rateDay}
                    onChange={(e) =>
                      setEdit({ ...edit, rateDay: e.target.value })
                    }
                    placeholder="Day"
                  />
                </div>
              </div>
            )}

            {a.status === "pending" && (
              <div className="mt-3 flex flex-wrap gap-2">
                {editId === a._id ? (
                  <>
                    <button
                      onClick={() => act(a, "approve", true)}
                      disabled={busy === a._id + "approve"}
                      className="rounded-full bg-emerald-500/20 px-4 py-1.5 text-xs text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-40"
                    >
                      Save edits &amp; publish
                    </button>
                    <button
                      onClick={() => {
                        setEditId(null);
                        setEdit(null);
                      }}
                      className="rounded-full glass px-4 py-1.5 text-xs text-white/60 hover:text-white"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      onClick={() => act(a, "approve", false)}
                      disabled={busy === a._id + "approve"}
                      className="rounded-full bg-emerald-500/20 px-4 py-1.5 text-xs text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-40"
                    >
                      {a.kind === "professional"
                        ? "Approve & publish"
                        : "Approve"}
                    </button>
                    {a.kind === "professional" && (
                      <button
                        onClick={() => startEdit(a)}
                        className="rounded-full glass px-4 py-1.5 text-xs text-white/70 hover:text-white"
                      >
                        Edit & publish
                      </button>
                    )}
                    <button
                      onClick={() => act(a, "reject", false)}
                      disabled={busy === a._id + "reject"}
                      className="rounded-full bg-red-500/15 px-4 py-1.5 text-xs text-red-300 hover:bg-red-500/25 disabled:opacity-40"
                    >
                      Reject
                    </button>
                  </>
                )}
              </div>
            )}

            {a.status === "approved" && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  onClick={() => toggleActive(a)}
                  disabled={busy === a._id + "active"}
                  className={`rounded-full px-4 py-1.5 text-xs disabled:opacity-40 ${
                    a.grantActive !== false
                      ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                      : "bg-red-500/15 text-red-300 hover:bg-red-500/25"
                  }`}
                >
                  {a.grantActive !== false
                    ? "Active — deactivate"
                    : "Inactive — reactivate"}
                </button>
                {a.kind === "gear-provider" && (
                  <span className="text-[11px] text-white/30">
                    Only affects their free membership perk — not linked to any
                    live listings.
                  </span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-white/30">
        Approving a professional publishes a first-name-only crew card on /gear.
        Gear-provider approvals are marked approved — onboard the items into the
        catalogue separately.
      </p>
    </section>
  );
}
