"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@cvx/_generated/api";
import { SmartImage } from "@/components/SmartImage";
import { OperationsCalendar } from "./OperationsCalendar";
import { RentalKit } from "@/components/rentals/RentalKit";
import { rentalDate, rentalTitle } from "@/lib/rentalPresentation";
import styles from "./AdminDashboard.module.css";
import { formatGbp } from "@/lib/pricing";
import { summarizeRentalKitPhotos } from "@/lib/rentalKit";
import { combineOperationalCalendarRentals } from "@/lib/rentalCalendar";

type RentalRevenueData = Extract<FunctionReturnType<typeof api.analytics.dashboardPanels>, { authorized: true }>;
type SignedCashData = Extract<FunctionReturnType<typeof api.analytics.verifiedCashByMonth>, { authorized: true }>;
const receiptMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const receiptMonthYear = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const signedCashMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const handoverDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });

function BookingAttributedRevenue({ data }: { data: RentalRevenueData }) {
  const maximum = Math.max(1, ...data.months.map(month => month.cashPence));
  const hasVerifiedLedger = data.verifiedReceiptCount > 0;
  const undatedCash = data.unassignedVerifiedReceiptCount > 0;
  const uncoveredMonths = data.partialReceipts || data.unassignedReceiptIssueCount > 0 || undatedCash;
  const issues = data.receiptIssueCount === 1 ? "1 receipt needs review" : `${data.receiptIssueCount} receipts need review`;
  const undatedReceipts = data.unassignedVerifiedReceiptCount === 1
    ? "1 verified receipt has no payment month"
    : `${data.unassignedVerifiedReceiptCount} verified receipts have no payment month`;
  const warnings = [
    data.receiptIssueCount > 0 ? issues : null,
    data.unassignedReceiptIssueCount > 0 ? `${data.unassignedReceiptIssueCount} unresolved without a valid date` : null,
    undatedCash ? `${undatedReceipts}${data.unassignedVerifiedCashPence > 0 ? ` (${formatGbp(data.unassignedVerifiedCashPence / 100)})` : ""}` : null,
    data.partialReceipts ? "1,000-record limit reached" : null,
  ].filter(Boolean);

  return <section className={styles.revenueSeries} aria-label="Booking-attributed revenue" data-testid="booking-attributed-series">
    <header className={styles.seriesHeading}>
      <div>
        <strong>Booking-attributed</strong>
        <span>By the booking’s payment month</span>
      </div>
      <span className={styles.seriesTag}>Rental ledger</span>
    </header>
    <div className={styles.receiptSummary}>
      <div>
        <span>Net card cash</span>
        <strong className={styles.receiptTotal}>{hasVerifiedLedger ? formatGbp(data.verifiedCashTotalPence / 100) : "—"}</strong>
      </div>
      {hasVerifiedLedger && <div>
        <span>Account credit · separate</span>
        <strong>{formatGbp(data.verifiedCreditTotalPence / 100)}</strong>
      </div>}
    </div>
    {warnings.length > 0 && <p className={styles.receiptWarning} role="status">{warnings.join(" · ")}</p>}
    <ol className={styles.receiptMonths} aria-label="Booking-attributed cash by booking payment month" role="list">
      {data.months.map(month => {
        const monthNeedsReview = month.receiptIssueCount > 0;
        const amountKnown = month.verifiedReceiptCount > 0;
        return <li key={month.at} data-incomplete={monthNeedsReview || uncoveredMonths}>
          <time dateTime={new Date(month.at).toISOString().slice(0, 7)} aria-label={receiptMonthYear.format(month.at)}>{receiptMonth.format(month.at)}</time>
          <strong>{amountKnown ? formatGbp(month.cashPence / 100) : <span aria-label="Cash not verified">—</span>}</strong>
          <div className={styles.receiptBar} aria-hidden="true">
            {amountKnown && <span style={{ width: `${Math.max(0, month.cashPence) / maximum * 100}%` }} />}
          </div>
          {monthNeedsReview && <small>{month.receiptIssueCount} to review</small>}
        </li>;
      })}
    </ol>
    {!hasVerifiedLedger && data.receiptIssueCount === 0 && data.unassignedReceiptIssueCount === 0 && !data.partialReceipts && <p className={styles.seriesEmpty}>No booking payments to attribute in the last six months.</p>}
    <details className={styles.receiptBasis}>
      <summary>How this is calculated</summary>
      <p>Rental cash is assigned to the booking’s first payment month; later changes stay with that booking. Refundable security is excluded. Account credit use is shown separately and is not new cash.</p>
    </details>
  </section>;
}

function formatSignedGbp(pence: number) {
  return pence < 0 ? `−${formatGbp(Math.abs(pence) / 100)}` : formatGbp(pence / 100);
}

function SignedCashRevenue({ data }: { data: SignedCashData | undefined | { authorized: false } }) {
  if (!data) return <section className={styles.revenueSeries} aria-label="Signed card cash" data-testid="signed-cash-series" aria-busy="true"><p className={styles.seriesEmpty}>Loading signed card records…</p></section>;
  if (!data.authorized) return <section className={styles.revenueSeries} aria-label="Signed card cash" data-testid="signed-cash-series"><p className={styles.seriesEmpty}>Signed card records are unavailable.</p></section>;

  const receivedPence = data.months.reduce((sum, month) => sum + month.receivedPence, 0);
  const refundedPence = data.months.reduce((sum, month) => sum + month.refundedPence, 0);
  const cashPence = receivedPence - refundedPence;
  const datedEventCount = data.months.reduce((sum, month) => sum + month.count, 0);
  const hasDatedActivity = datedEventCount > 0;
  const hasAnyActivity = hasDatedActivity || data.undated.count > 0;
  const maxMagnitude = Math.max(1, ...data.months.map(month => Math.abs(month.cashPence)));
  const hasCoverageGap = data.incompleteBookings > 0 || data.truncated;
  const undatedNet = data.undated.receivedPence - data.undated.refundedPence;
  const undatedLabel = data.undated.count === 1 ? "1 event has no transaction month" : `${data.undated.count} events have no transaction month`;

  return <section className={styles.revenueSeries} aria-label="Signed card cash" data-testid="signed-cash-series">
    <header className={styles.seriesHeading}>
      <div>
        <strong>Signed card cash</strong>
        <span>By London transaction month</span>
      </div>
      <span className={`${styles.seriesTag} ${styles.signedTag}`}>Payment records</span>
    </header>
    <div className={styles.signedCashSummary}>
      <div className={styles.signedNet}>
        <span>Net cash · dated period</span>
        <strong data-negative={cashPence < 0}>{hasDatedActivity ? formatSignedGbp(cashPence) : "—"}</strong>
      </div>
      <div><span>Received · dated</span><strong>{hasDatedActivity ? formatGbp(receivedPence / 100) : "—"}</strong></div>
      <div><span>Refunded · dated</span><strong>{hasDatedActivity ? formatGbp(refundedPence / 100) : "—"}</strong></div>
    </div>
    {hasCoverageGap && <p className={styles.receiptWarning} role="status">
      {data.incompleteBookings > 0 ? `${data.incompleteBookings} rentals need payment reconciliation` : "Some rentals are still being checked"}
      {data.truncated ? " · reporting limit reached" : ""}
    </p>}
    {data.checkedBookings > 0 && <p className={styles.coverageNote}>
      {data.checkedBookings} rentals checked{data.incompleteBookings > 0 ? ` · ${data.incompleteBookings} incomplete` : " · all checked records reconciled"}
      {data.truncated ? " · more records may remain" : ""}
    </p>}
    {data.undated.count > 0 && <p className={styles.undatedCash} data-testid="signed-cash-undated">
      <span>{undatedLabel}</span>
      <strong>{formatSignedGbp(undatedNet)}</strong>
      <small>{formatGbp(data.undated.receivedPence / 100)} received · {formatGbp(data.undated.refundedPence / 100)} refunded</small>
    </p>}
    {!hasAnyActivity && !hasCoverageGap && <p className={styles.seriesEmpty}>No verified card activity in the last six months.</p>}
    <ol className={`${styles.receiptMonths} ${styles.signedCashMonths}`} aria-label="Signed card cash by London transaction month" role="list">
      {data.months.map(month => {
        const monthName = receiptMonthYear.format(month.at);
        const active = month.count > 0;
        const magnitude = Math.abs(month.cashPence) / maxMagnitude * 48;
        const style = month.cashPence < 0
          ? { left: `${50 - magnitude}%`, width: `${magnitude}%` }
          : { left: "50%", width: `${magnitude}%` };
        const ariaLabel = active
          ? `${monthName}: net ${formatSignedGbp(month.cashPence)}; ${formatGbp(month.receivedPence / 100)} received; ${formatGbp(month.refundedPence / 100)} refunded; ${month.count} signed payment events`
          : `${monthName}: no verified dated payment events`;
        return <li key={month.at} data-negative={month.cashPence < 0} data-empty={!active} aria-label={ariaLabel}>
          <time dateTime={new Date(month.at).toISOString().slice(0, 7)} aria-label={monthName}>{signedCashMonth.format(month.at)}</time>
          <strong>{active ? formatSignedGbp(month.cashPence) : "—"}</strong>
          <small>{active ? `${formatGbp(month.receivedPence / 100)} in · ${formatGbp(month.refundedPence / 100)} back` : "No verified activity"}</small>
          <div className={styles.signedCashBar} aria-hidden="true"><span data-negative={month.cashPence < 0} style={style} /></div>
        </li>;
      })}
    </ol>
    <details className={styles.receiptBasis}>
      <summary>What is included?</summary>
      <p>Successful, reconciled rental card payments and refunds are dated in the London month they reached Stripe. This cash-movement view is separate from the booking-attributed series above. Account credit is not card cash; refundable security is excluded. Dates that cannot be verified stay in the undated line.</p>
    </details>
  </section>;
}

function RentalRevenue({ data, signedCash }: { data: RentalRevenueData; signedCash: SignedCashData | undefined | { authorized: false } }) {
  return <div className={styles.revenueSeriesStack}>
    <BookingAttributedRevenue data={data} />
    <SignedCashRevenue data={signedCash} />
  </div>;
}

export function AdminDashboard({ token, unread, alerts, onRental, onRentals, onCalendar, onMessages, onReviewQueue, onReports, onInventory }: {
  token: string; unread: number; alerts: number;
  onRental: (id: string) => void; onRentals: () => void; onCalendar: (monthStart?: number) => void;
  onMessages: () => void; onReviewQueue?: () => void; onReports: () => void;
  onInventory?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const summary = useQuery(api.analytics.adminSummary, { token, now });
  const panels = useQuery(api.analytics.dashboardPanels, { token, now });
  const signedCash = useQuery(api.analytics.verifiedCashByMonth, { token, now });
  const website = useQuery(api.analytics.insights, { token, days:30, now });
  const demand = useQuery(api.analytics.cartDemand, { token, days:30, now });
  if (!summary) return <section className={styles.loading} aria-busy="true">Loading rental operations…</section>;
  if (!summary.authorized) return <p role="alert" className={styles.loading}>Unlock the admin panel to view rental operations.</p>;
  if (!Array.isArray(summary.awaitingCollection)) return <section className={styles.loading} role="status">The rental overview is temporarily unavailable. <button className={styles.more} onClick={onRentals}>Open Rentals →</button></section>;

  const paidPendingVerification = summary.paidPendingVerification ?? [];
  const pendingVerification = summary.awaitingCollection.filter(row => row.verification !== "verified" || row.requiresDroneLicence && row.droneVerification !== "approved");
  const groups = [
    { key: "unconfirmed", title: "Paid · not confirmed", description: "Payment is recorded, but Didit or stock checks still need to finish. These rentals are not confirmed.", rows: paidPendingVerification, empty: "No paid rentals are waiting on verification or availability." },
    { key: "active", title: "Current rentals", description: "Collected equipment stays here until its return is recorded.", rows: summary.ongoing, empty: "No equipment is currently marked on hire." },
    { key: "verification", title: "Verification follow-up", description: "Confirmed rentals needing identity, address or drone document review.", rows: pendingVerification, empty: "No confirmed rentals are awaiting document verification." },
  ];
  const operationalCalendarRentals = combineOperationalCalendarRentals(
    summary.ongoing,
    summary.awaitingCollection,
    paidPendingVerification,
  );
  return <section className={styles.dashboard} aria-label="Rental operations">
    <div className={styles.metrics}>
      <article><span>Active rentals</span><strong>{summary.ongoing.length}</strong><small>{summary.overdueCount ? `${summary.overdueCount} past an agreed return time` : "Recorded as on hire"}</small></article>
      <article><span>Confirmed rentals</span><strong>{summary.awaitingCollection.length}</strong><small>Awaiting collection or delivery</small></article>
      <article><span>Items out</span><strong>{summary.itemsOut ?? "—"}</strong><small>Units across equipment on hire</small></article>
      <article><span>Paid · not confirmed</span><strong>{paidPendingVerification.length}</strong><small>Verification or availability still pending</small></article>
      <article><span>Verification follow-up</span><strong>{pendingVerification.length}</strong><small>Confirmed rentals needing document checks</small></article>
      <article><span>Overdue returns</span><strong>{summary.overdueCount}</strong><small>Against agreed London return times</small></article>
    </div>
    <div className={styles.columns}><div className={styles.primary}>
      {groups.map(group => <section key={group.key} className={styles.panel} aria-label={group.title}>
        <header><div><h2>{group.title}<span>{group.rows.length}</span></h2><p>{group.description}</p></div><button onClick={onRentals}>View rentals →</button></header>
        {group.rows.length === 0 ? <p className={styles.empty}>{group.empty}</p> : <div className={styles.list}>
          {group.rows.slice(0, 4).map(rental => {
            const kitSummary = summarizeRentalKitPhotos(rental.kit);
            return <article key={rental._id} className={styles.rental}>
            <div className={styles.rentalPhotos} aria-label="Equipment in this rental">
              {kitSummary.photos.map((item, index) => <div key={index} className={styles.rentalPhoto} title={item.title}><SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={item.title} className={styles.rentalPhotoImage}/>{(item.qty ?? 1) > 1 && <span>×{item.qty}</span>}</div>)}
            </div>
            <div className={styles.rentalSummary}>
              <div className={styles.kitSummary}><h3 title={rental.kit[0]?.title ?? rental.items}>{rentalTitle(rental.kit[0]?.title ?? rental.items ?? "Rental kit")}</h3><span className={styles.source}>DB Cinema Web</span><p>{rental.start != null && rental.end != null ? rentalDate(rental.start, rental.end) : "Dates need review"}</p><small>{kitSummary.unitCount} {kitSummary.unitCount===1?"unit":"units"} · {kitSummary.listingCount} {kitSummary.listingCount===1?"listing":"listings"}</small></div>
              <div className={styles.customer}><h4>{rental.customerName || rental.guestEmail}</h4><p>{rental.guestEmail}</p><span className={rental.overdue || rental.deadlineNeedsReview || rental.stockReviewPending || rental.verificationConfirmationIssue ? styles.warning : styles.status}>{rental.deadlineNeedsReview ? "Check return time" : rental.overdue ? "Return overdue" : group.key === "active" ? "On hire" : group.key === "unconfirmed" ? rental.verificationConfirmationIssue === "manager_capacity_conflict" ? "Manager stock conflict · not confirmed" : rental.stockReviewPending || rental.verificationConfirmationIssue === "inventory_unavailable" ? "Stock review · not confirmed" : rental.verificationConfirmationIssue === "rental_window_expired" ? "Dates passed · update required" : rental.verificationConfirmationIssue ? "Confirmation needs attention" : rental.verification === "verified" ? "Didit approved · finalizing" : "Verification pending · not confirmed" : "Needs verification"}</span>{rental.unrecordedPickupUnits > 0 && <span className={styles.warning}>{rental.unrecordedPickupUnits} {rental.unrecordedPickupUnits === 1 ? "unit" : "units"} without a pickup record</span>}</div>
            </div>
            <div className={styles.rentalActions}><details className={styles.kitDetails}><summary>Equipment & handover details <span>+</span></summary><RentalKit items={rental.kit} compact /><p>{rental.fulfilment === "delivery" ? "Delivery" : "Collection"}{rental.pickupTime ? ` · ${rental.pickupTime}` : " · time to confirm"}</p><p>{rental.returnTime && rental.returnDay != null ? `Latest return · ${handoverDate.format(rental.returnDay)} · ${rental.returnTime} London time` : "Return time to confirm"}</p></details>
            <footer><span>{rental.fulfilment === "delivery" ? "Delivery" : "Collection"} · {rental.pickupTime ?? "Time to confirm"}</span><button onClick={() => onRental(rental._id)}>Manage rental →</button></footer></div>
            </article>;
          })}
          {group.rows.length > 4 && <button className={styles.more} onClick={onRentals}>View all {group.rows.length} {group.key === "active" ? "active" : group.key === "unconfirmed" ? "paid unconfirmed" : "verification follow-up"} rentals →</button>}
        </div>}
      </section>)}
      {summary.paidPendingVerificationTruncated && <p role="status" className={styles.panelNote}>Showing the 100 most recent paid rentals awaiting confirmation. Open Rentals to search earlier cases.</p>}
    </div><aside className={styles.secondary}>
      {operationalCalendarRentals.every(row=>Array.isArray(row.calendarLines)) ? <OperationsCalendar rentals={operationalCalendarRentals} onRental={onRental} onCalendar={onCalendar}/> : <section className={styles.panel}><h2>Rental calendar</h2><p className={styles.empty}>The calendar data is temporarily unavailable.</p><button className={styles.more} onClick={()=>onCalendar()}>Open calendar →</button></section>}
      <section className={`${styles.panel} ${styles.revenue}`} aria-label="Rental revenue">
        <header><h2>Rental revenue</h2><span>Last 6 months</span></header>
        {panels?.authorized ? <RentalRevenue data={panels} signedCash={signedCash} /> : <p className={styles.empty}>Loading rental revenue…</p>}
      </section>
      <section className={`${styles.panel} ${styles.inventory}`}><header><h2>Inventory at a glance</h2>{onInventory&&<button onClick={onInventory}>View inventory →</button>}</header><div className={styles.catalogueTiles}>{panels?.authorized&&panels.categories.map(c=><div key={c.name}><span>{c.name}</span><strong>{c.count}</strong><small>catalogue listings</small></div>)}</div>{panels?.authorized&&panels.partialCatalogue&&<p className={styles.panelNote}>First 1,000 catalogue listings shown.</p>}</section>
    </aside></div>
    <section className={`${styles.panel} ${styles.website}`} aria-label="Website activity summary">
      <header><div><h2>Website activity</h2><p>Last 30 days · anonymous browsers · admin traffic excluded</p></div><button onClick={onReports}>Explore Insights →</button></header>
      {website?.authorized ? <><div className={styles.websiteMetrics}>{[
        ["Page views", website.pageViews], ["Unique browsers", website.uniqueVisitors], ["Equipment searches", website.searchCount], ["Cart additions", website.cartAdds], ["Active members", website.membership.active], ["Gaffer calls", website.gaffer], ["No-result searches", website.noResults], ["Interest registrations",website.interest]
      ].map(([label,value])=><button key={label} onClick={onReports}><span>{label}</span><strong>{value}</strong></button>)}</div>{website.eventsPartial&&<p role="status">Traffic: latest 20,000 events shown; counts may be incomplete.</p>}{website.purchasesPartial&&<p role="status">Paid bookings: latest 10,000 payment records checked; count may be incomplete.</p>}
      <div className={styles.funnel}><span>Last 24 hours</span><span>{summary.live} opted-in browsers seen in 15m</span><span>Opted-in activity: {summary.views24} page views → {summary.carts24} cart additions → {summary.checkouts24} checkout starts</span><span>Paid receipts across all analytics choices: {summary.purchasesPartial ? "at least " : ""}{summary.purchases24}</span><span>These are separate measures; paid receipts are not divided by opted-in page views. Receipt counts use saved checkout evidence, not live bank or refund status. Earlier records without payment evidence are excluded.</span></div>
      <div className={styles.websiteLists}><section><h3>Most visited pages</h3>{website.pages.slice(0,5).map(([path,count])=><div key={path}><span>{path}</span><strong>{count} browsers</strong></div>)}{!website.pages.length&&<p>No visits recorded yet.</p>}</section><section><h3>Popular searches</h3>{website.searches.slice(0,5).map(([term,count])=><div key={term}><span>{term}</span><strong>{count}</strong></div>)}{!website.searches.length&&<p>No searches recorded yet.</p>}</section><section><h3>Unmet demand · 7 days</h3>{summary.topMisses.map(([term,count])=><div key={term}><span>{term}</span><strong>{count}</strong></div>)}{!summary.topMisses.length&&<p>No unsuccessful searches recorded.</p>}</section></div></> : <p className={styles.empty}>Loading website activity…</p>}
    </section>
    {demand?.authorized && <section className={styles.panel} aria-label="Equipment demand summary"><header><h2>Equipment demand · 30 days</h2><button onClick={onReports}>Detailed demand →</button></header><p className={styles.panelNote}>{demand.total} recorded cart additions and interest registrations{demand.partial && ' · some earlier activity is outside the sample'}</p><div className={styles.demandRows}>{demand.top.slice(0,5).map(row=><article key={row.listingId??row.title}><SmartImage fit="contain" src={row.heroImage} fallbackSources={row.imageSources} alt={row.title} className={styles.demandImage}/><div><strong>{row.title}</strong><small>{row.cartAdds} cart additions · {row.interestRequests} interest registrations · {row.units} units</small><meter min={0} max={Math.max(1,...demand.top.map(item=>item.adds))} value={row.adds} aria-label={`${row.title} demand`}/></div><b>{row.adds}</b></article>)}</div>{!demand.top.length&&<p className={styles.empty}>No equipment demand recorded yet.</p>}</section>}
    <div className={styles.tools}><button onClick={onMessages}>Messages · {unread} unread</button>{onReviewQueue && <button onClick={onReviewQueue}>Review queue{alerts > 0 ? ` · ${alerts >= 30 ? "30+" : alerts} to review` : ""}</button>}</div>
  </section>;
}
