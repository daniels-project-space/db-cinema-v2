"use client";

import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useState} from "react";
import {BookingTile} from "./BookingTile";
import {BookingSections} from "./BookingSections";
import {AuthenticatedBookingDownload} from "./AuthenticatedBookingDownload";
import {SmartImage} from "@/components/SmartImage";
import {formatGbp} from "@/lib/pricing";
import {rentalTitle} from "@/lib/rentalPresentation";
import {groupOf,fmtRange,groupOverlappingRentals,type EnrichedBooking} from "@/lib/bookingDisplay";
import {rentalStageLabel} from "../../../shared/rentalReadiness";
import styles from "./RenterOverview.module.css";

/** Renter-owned rentals and conversations only. Operational/account-directory
 * controls belong to the separate admin workspace. */
export function RenterOverview({bookings,token,historyLoading,unreadMessages,onOpenChat,onOpenCalendar}: {
  bookings:EnrichedBooking[]|null|undefined;token:string;historyLoading:boolean;unreadMessages:number;
  onOpenChat:(bookingId?:string)=>void;onOpenCalendar:()=>void;
}) {
  const [expanded,setExpanded]=useState<string|null>(null);
  const searchParams=useSearchParams();
  const rentals=bookings??[];
  const reviewRental=searchParams.get("review")==="1"
    ? rentals.find(booking=>booking._id===searchParams.get("rental")&&booking.status==="returned"&&groupOf(booking)==="past")
    : undefined;
  const featured=["active","upcoming","pending"].flatMap(group=>rentals.filter(b=>groupOf(b)===group)
    .sort((a,b)=>(group==="active"?a.end??a.at:a.start??a.at)-(group==="active"?b.end??b.at:b.start??b.at)))[0];
  const remaining=rentals.filter(booking=>booking._id!==featured?._id&&booking._id!==reviewRental?._id);
  const upcoming = groupOverlappingRentals(rentals.filter(booking => ["active", "upcoming"].includes(groupOf(booking))))
    .filter(group => group.length > 1 || group[0]._id !== featured?._id);
  const past = remaining.filter(booking => groupOf(booking) === "past").map(booking => [booking]);
  return <div className={styles.root} data-testid="renter-overview">
    <div className={styles.toolbar} data-testid="renter-rental-shortcuts"><p>Your equipment, dates and conversations.</p><nav aria-label="Rental shortcuts"><button type="button" onClick={onOpenCalendar}>Calendar</button><button type="button" onClick={()=>onOpenChat(featured?._id)}>Messages{unreadMessages>0?` (${unreadMessages})`:""}</button><Link href="/gear">Browse gear <span aria-hidden>→</span></Link></nav></div>
    {historyLoading&&<p role="status" className={styles.loading}>Loading the rest of your rental history…</p>}

    {reviewRental&&<BookingTile booking={reviewRental} token={token} onOpenChat={onOpenChat}/>}
    {bookings===undefined?<p role="status" className={styles.loading}>Loading your rentals…</p>:featured?<BookingTile booking={featured} token={token} featured onOpenChat={onOpenChat}/>:!reviewRental&&<section className={styles.empty}><h2>{rentals.length?"Your next rental starts here":"Welcome to your rental workspace"}</h2><p>Browse equipment, choose your dates and keep the booking conversation here.</p><Link href="/gear">Find equipment →</Link></section>}
    <div className={styles.workspace}>
      <div className={styles.primary}>
        {featured&&<section className={styles.kit}><header><h2>Kit contents</h2><span>{featured.lineItems.reduce((sum,line)=>sum+line.qty,0)} items</span></header><div className={styles.kitStrip}>
          {featured.lineItems.map((line,index)=><article key={`${line.listingId}-${index}`} className={styles.kitItem}>
            <SmartImage fit="contain" src={line.heroImage} fallbackSources={line.imageSources} alt={rentalTitle(line.title)} className={styles.kitImage}/>
            <strong>{rentalTitle(line.title)}</strong><span>Quantity {line.qty}</span>
            <small>{new Date(line.start).toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short"})} – {new Date(line.end).toLocaleDateString("en-GB",{timeZone:"UTC",day:"numeric",month:"short"})}</small>
          </article>)}
        </div></section>}

      </div>
    </div>
    <div className={styles.rentalArchive} data-testid="renter-rental-history">
      {[{key:"upcoming",title:"Upcoming rentals",groups:upcoming},{key:"past",title:"Past rentals",groups:past}].map(section => {
        const isPast = section.key === "past";
        const showAll = expanded === section.key;
        const visible = showAll ? section.groups : section.groups.slice(0, 3);
        const rows = visible.flatMap(group => group.map((booking, index) => ({
          booking, groupSize: group.length, firstInGroup: index === 0,
        })));
        return <section key={section.key} className={styles.history}>
          <header><h2>{section.title}</h2>{section.groups.length > 3 && <button type="button" aria-expanded={showAll} onClick={() => setExpanded(showAll ? null : section.key)}>{showAll ? "Show fewer" : "View all"} →</button>}</header>
          <table>
            <thead><tr><th>Equipment</th><th>Dates</th><th>{isPast ? "Total" : "Status"}</th><th>{isPast ? "Invoice" : "Total"}</th></tr></thead>
            <tbody>{rows.map(({ booking, groupSize, firstInGroup }) => {
              const equipment = booking.lineItems.length
                ? booking.lineItems.map(line => rentalTitle(line.title)).join(", ")
                : "Rental kit";
              const stage = rentalStageLabel(booking);
              return <tr key={booking._id} data-booking-id={booking._id} data-overlap-rental={groupSize > 1 || undefined} data-overlap-first={groupSize > 1 && firstInGroup || undefined}>
                <td>
                  {firstInGroup && groupSize > 1 && <span className={styles.overlapLabel}>Overlapping dates · {groupSize} separate rentals</span>}
                  <div className={styles.archiveRentalRow}>
                    <div className={styles.archiveCoverage} data-testid="rental-item-coverage">
                      {booking.lineItems.length ? booking.lineItems.map((line, index) => <div className={styles.archiveItem} data-testid="rental-item-coverage-entry" data-listing-id={line.listingId} key={`${line.listingId}-${index}`}>
                        <SmartImage fit="contain" src={line.heroImage} fallbackSources={line.imageSources} alt="" className={styles.archiveItemImage}/>
                        <span className={styles.archiveItemTitle} data-testid="rental-item-title">{rentalTitle(line.title)}</span>
                        <span className={styles.archiveItemQuantity}>×{line.qty}</span>
                      </div>) : <span className={styles.archiveItemTitle}>Rental kit</span>}
                    </div>
                    <button type="button" className={styles.archiveRental} aria-label={`Open chat about ${equipment}`} onClick={() => onOpenChat(booking._id)}><small>Open rental chat →</small></button>
                  </div>
                </td>
                <td data-label="Dates">{booking.start != null && booking.end != null ? fmtRange(booking.start, booking.end) : "To confirm"}</td>
                <td data-label={isPast ? "Total" : "Status"}>{isPast ? formatGbp(booking.total) : <span className={styles.archiveStatus} data-ready={stage === "Verification approved" || stage === "On hire"}>{stage}</span>}</td>
                <td data-label={isPast ? "Invoice" : "Rental total"}>{isPast && booking.status === "returned" && token && token !== "preview"
                  ? <AuthenticatedBookingDownload bookingId={booking._id} token={token} kind="invoice" label="PDF" ariaLabel={`Download invoice for ${equipment}`}/>
                  : isPast ? "Not available" : formatGbp(booking.total)}</td>
              </tr>;
            })}</tbody>
          </table>
          {!rows.length && <p>{historyLoading ? "Loading rentals…" : "No rentals to show."}</p>}
        </section>;
      })}
      <section className={styles.conversations}><header><h2>Need support?</h2>{unreadMessages>0&&<span className={styles.unread}>{unreadMessages} unread</span>}</header><p>Our team can help with bookings, collections and equipment questions.</p>{featured&&<button type="button" onClick={()=>onOpenChat(featured._id)}>Message about this rental <span aria-hidden>→</span></button>}<button type="button" className={styles.support} onClick={()=>onOpenChat("general")}>Contact the rental team <span aria-hidden>→</span></button></section>
    </div>
    {remaining.length>0&&<details className={styles.allActions} open={remaining.some(b=>groupOf(b)==="pending")||undefined}><summary>{remaining.some(b=>groupOf(b)==="pending")?"Payment needed · ":""}All rental details & actions</summary><BookingSections bookings={remaining} token={token} onOpenChat={onOpenChat} featureFirst={false}/></details>}
  </div>;
}
