"use client";

import { useEffect, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { SmartImage } from "@/components/SmartImage";
import { OperationsCalendar } from "./OperationsCalendar";
import { RentalKit } from "@/components/rentals/RentalKit";
import { rentalDate, rentalTitle } from "@/lib/rentalPresentation";
import styles from "./AdminDashboard.module.css";
import { formatGbp } from "@/lib/pricing";
import { groupRentalKitPhotos } from "@/lib/rentalKit";

export function AdminDashboard({ token, unread, alerts, onRental, onRentals, onCalendar, onMessages, onReports, onInventory }: {
  token: string; unread: number; alerts: number;
  onRental: (id: string) => void; onRentals: () => void; onCalendar: () => void;
  onMessages: () => void; onReports: () => void;
  onInventory?: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const summary = useQuery(api.analytics.adminSummary, { token, now });
  const panels = useQuery(api.analytics.dashboardPanels, { token, now });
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
  return <section className={styles.dashboard} aria-label="Rental operations">
    <div className={styles.metrics}>
      <button onClick={onRentals}><span>Active rentals</span><strong>{summary.ongoing.length}</strong><small>{summary.overdueCount ? `${summary.overdueCount} past an agreed return time` : "Recorded as on hire"}</small></button>
      <button onClick={onRentals}><span>Confirmed rentals</span><strong>{summary.awaitingCollection.length}</strong><small>Awaiting collection or delivery</small></button>
      <button onClick={onRentals}><span>Items out</span><strong>{summary.itemsOut ?? "—"}</strong><small>Units across equipment on hire</small></button>
      <button onClick={onRentals}><span>Paid · not confirmed</span><strong>{paidPendingVerification.length}</strong><small>Verification or availability still pending</small></button>
      <button onClick={onRentals}><span>Verification follow-up</span><strong>{pendingVerification.length}</strong><small>Confirmed rentals needing document checks</small></button>
      <button onClick={onRentals}><span>Overdue returns</span><strong>{summary.overdueCount}</strong><small>Against agreed London return times</small></button>
    </div>
    <div className={styles.columns}><div className={styles.primary}>
      {groups.map(group => <section key={group.key} className={styles.panel} aria-label={group.title}>
        <header><div><h2>{group.title}<span>{group.rows.length}</span></h2><p>{group.description}</p></div><button onClick={onRentals}>View rentals →</button></header>
        {group.rows.length === 0 ? <p className={styles.empty}>{group.empty}</p> : <div className={styles.list}>
          {group.rows.slice(0, 4).map(rental => <article key={rental._id} className={styles.rental}>
            <div className={styles.rentalPhotos} aria-label="Equipment in this rental">
              {groupRentalKitPhotos(rental.kit).map((item, index) => <div key={index} className={styles.rentalPhoto} title={item.title}><SmartImage fit="contain" src={item.heroImage} fallbackSources={item.imageSources} alt={item.title} className={styles.rentalPhotoImage}/>{(item.qty ?? 1) > 1 && <span>×{item.qty}</span>}</div>)}
            </div>
            <div className={styles.rentalSummary}>
              <div className={styles.kitSummary}><h3 title={rental.kit[0]?.title ?? rental.items}>{rentalTitle(rental.kit[0]?.title ?? rental.items ?? "Rental kit")}</h3><span className={styles.source}>DB Cinema Web</span><p>{rental.start != null && rental.end != null ? rentalDate(rental.start, rental.end) : "Dates need review"}</p><small>{rental.kit.reduce((total,line)=>total+line.qty,0)} {rental.kit.reduce((total,line)=>total+line.qty,0)===1?"unit":"units"} · {rental.kit.length} {rental.kit.length===1?"listing":"listings"}</small></div>
              <div className={styles.customer}><h4>{rental.customerName || rental.guestEmail}</h4><p>{rental.guestEmail}</p><span className={rental.overdue || rental.deadlineNeedsReview || rental.verificationConfirmationIssue ? styles.warning : styles.status}>{rental.deadlineNeedsReview ? "Check return time" : rental.overdue ? "Return overdue" : group.key === "active" ? "On hire" : group.key === "unconfirmed" ? rental.verificationConfirmationIssue === "manager_capacity_conflict" ? "Manager stock conflict · not confirmed" : rental.verificationConfirmationIssue === "inventory_unavailable" ? "Stock review · not confirmed" : rental.verificationConfirmationIssue === "rental_window_expired" ? "Dates passed · update required" : rental.verificationConfirmationIssue ? "Confirmation needs attention" : rental.verification === "verified" ? "Didit approved · finalizing" : "Verification pending · not confirmed" : "Needs verification"}</span></div>
            </div>
            <div className={styles.rentalActions}><details className={styles.kitDetails}><summary>Equipment & handover details <span>+</span></summary><RentalKit items={rental.kit} compact /><p>{rental.fulfilment === "delivery" ? "Delivery" : "Collection"}{rental.pickupTime ? ` · ${rental.pickupTime}` : " · time to confirm"}{rental.returnTime ? ` · latest return ${rental.returnTime}` : " · return time to confirm"}</p></details>
            <footer><span>{rental.fulfilment === "delivery" ? "Delivery" : "Collection"} · {rental.pickupTime ?? "Time to confirm"}</span><button onClick={() => onRental(rental._id)}>Manage rental →</button></footer></div>
          </article>)}
          {group.rows.length > 4 && <button className={styles.more} onClick={onRentals}>View all {group.rows.length} {group.key === "active" ? "active" : group.key === "unconfirmed" ? "paid unconfirmed" : "verification follow-up"} rentals →</button>}
        </div>}
      </section>)}
      {summary.paidPendingVerificationTruncated && <p role="status" className={styles.panelNote}>Showing the 100 most recent paid rentals awaiting confirmation. Open Rentals to search earlier cases.</p>}
    </div><aside className={styles.secondary}>
      {[...summary.ongoing,...summary.awaitingCollection].every(row=>Array.isArray(row.calendarLines)) ? <OperationsCalendar rentals={[...summary.ongoing,...summary.awaitingCollection]} onRental={onRental} onCalendar={onCalendar}/> : <section className={styles.panel}><h2>Rental calendar</h2><p className={styles.empty}>The calendar data is temporarily unavailable.</p><button className={styles.more} onClick={onCalendar}>Open calendar →</button></section>}
      <section className={`${styles.panel} ${styles.revenue}`}><header><h2>Rental revenue</h2><span>First paid · last 6 months</span></header>{panels?.authorized ? panels.receiptsAvailable ? <><strong className={styles.receiptTotal}>{formatGbp((panels.totalPence ?? 0) / 100)}</strong><p className={styles.panelNote}>Account credit used: {formatGbp((panels.creditTotalPence ?? 0) / 100)} · not added to revenue</p><p className={styles.panelNote}>Card payments less confirmed refunds, excluding refundable security. Grouped by first payment date (or booking date if unavailable), including later changes to those bookings. Excludes adjustments to older bookings. This is not monthly cash flow; unresolved payments or cancellations hide the total.</p><svg viewBox="0 0 500 130" role="img" aria-label="Rental revenue by initial payment month"><title>Rental revenue by initial payment month</title>{[20,60,100].map(y => <path key={y} d={`M20 ${y}H485`} stroke="#ffffff10" />)}<polyline fill="none" stroke="#bd8d6c" strokeWidth="2" points={panels.months.map((m,i) => `${25+i*90},${110-(Number(m.rentalPence??0)/Math.max(1,...panels.months.map(n=>Number(n.rentalPence??0))))*90}`).join(" ")} />{panels.months.map(m=><circle key={m.at} cx={25+panels.months.indexOf(m)*90} cy={110-(Number(m.rentalPence??0)/Math.max(1,...panels.months.map(n=>Number(n.rentalPence??0))))*90} r="3" fill="#bd8d6c" />)}</svg><div className={styles.receiptMonths}>{panels.months.map(m=><span key={m.at}>{new Date(m.at).toLocaleDateString("en-GB",{month:"short",timeZone:"UTC"})}</span>)}</div></> : <p className={styles.empty} role="status">Rental revenue unavailable. {panels.receiptUnavailableReason}</p> : <p className={styles.empty}>Loading rental revenue…</p>}</section>
      <section className={`${styles.panel} ${styles.inventory}`}><header><h2>Inventory at a glance</h2>{onInventory&&<button onClick={onInventory}>View inventory →</button>}</header><div className={styles.catalogueTiles}>{panels?.authorized&&panels.categories.map(c=><div key={c.name}><span>{c.name}</span><strong>{c.count}</strong><small>catalogue listings</small></div>)}</div>{panels?.authorized&&panels.partialCatalogue&&<p className={styles.panelNote}>First 1,000 catalogue listings shown.</p>}</section>
    </aside></div>
    <section className={`${styles.panel} ${styles.website}`} aria-label="Website activity summary">
      <header><div><h2>Website activity</h2><p>Last 30 days · anonymous browsers · admin traffic excluded</p></div><button onClick={onReports}>Explore Insights →</button></header>
      {website?.authorized ? <><div className={styles.websiteMetrics}>{[
        ["Page views", website.pageViews], ["Unique browsers", website.uniqueVisitors], ["Equipment searches", website.searchCount], ["Cart additions", website.cartAdds], ["Active members", website.membership.active], ["Gaffer calls", website.gaffer], ["No-result searches", website.noResults], ["Interest registrations",website.interest]
      ].map(([label,value])=><button key={label} onClick={onReports}><span>{label}</span><strong>{value}</strong></button>)}</div>{website.eventsPartial&&<p role="status">Traffic: latest 20,000 events shown; counts may be incomplete.</p>}{website.purchasesPartial&&<p role="status">Paid bookings: latest 10,000 payment records checked; count may be incomplete.</p>}
      <div className={styles.funnel}><span>Last 24 hours</span><span>{summary.live} browsers seen in 15m</span><span>{summary.views24} views → {summary.carts24} cart additions → {summary.checkouts24} checkout starts → {summary.purchasesPartial ? "At least " : ""}{summary.purchases24} recorded paid bookings</span><span>{summary.conversion}% recorded paid bookings / page-view ratio · {summary.views7} views in 7d</span><span>Based on saved checkout evidence and first payment time; not a live bank or refund check. Earlier records without payment evidence are excluded.</span></div>
      <div className={styles.websiteLists}><section><h3>Most visited pages</h3>{website.pages.slice(0,5).map(([path,count])=><div key={path}><span>{path}</span><strong>{count} browsers</strong></div>)}{!website.pages.length&&<p>No visits recorded yet.</p>}</section><section><h3>Popular searches</h3>{website.searches.slice(0,5).map(([term,count])=><div key={term}><span>{term}</span><strong>{count}</strong></div>)}{!website.searches.length&&<p>No searches recorded yet.</p>}</section><section><h3>Unmet demand · 7 days</h3>{summary.topMisses.map(([term,count])=><div key={term}><span>{term}</span><strong>{count}</strong></div>)}{!summary.topMisses.length&&<p>No unsuccessful searches recorded.</p>}</section></div></> : <p className={styles.empty}>Loading website activity…</p>}
    </section>
    {demand?.authorized && <section className={styles.panel} aria-label="Equipment demand summary"><header><h2>Equipment demand · 30 days</h2><button onClick={onReports}>Detailed demand →</button></header><p className={styles.panelNote}>{demand.total} cart additions and interest registrations</p><div className={styles.demandRows}>{demand.top.slice(0,5).map(row=><article key={row.listingId??row.title}><SmartImage fit="contain" src={row.heroImage} fallbackSources={row.imageSources} alt={row.title} className={styles.demandImage}/><div><strong>{row.title}</strong><small>{row.cartAdds} cart additions · {row.interestRequests} interest registrations · {row.units} units</small><meter min={0} max={Math.max(1,...demand.top.map(item=>item.adds))} value={row.adds} aria-label={`${row.title} demand`}/></div><b>{row.adds}</b></article>)}</div>{!demand.top.length&&<p className={styles.empty}>No equipment demand recorded yet.</p>}</section>}
    <div className={styles.tools}><button onClick={onMessages}>Messages · {unread} unread</button><span>{alerts} operational alerts</span></div>
  </section>;
}
