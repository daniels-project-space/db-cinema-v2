"use client";
import { useState } from "react";
import { rentalTitle } from "@/lib/rentalPresentation";
import { londonStartOfDay } from "@/lib/bookingDisplay";
import { groupCalendarLinesByListing, groupCalendarLinesByPeriod, type CalendarLine } from "@/lib/rentalCalendar";
import styles from "./AdminDashboard.module.css";
import { SmartImage } from "@/components/SmartImage";

type Rental = { _id:string; customerName?:string|null; guestEmail?:string; status:string; calendarLines:CalendarLine[]; stockReviewPending?:boolean };
const DAY=86400000;
const weekdays=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
function currentMonth(){const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/London",year:"numeric",month:"numeric"}).formatToParts(new Date());return {year:Number(parts.find(p=>p.type==="year")!.value),month:Number(parts.find(p=>p.type==="month")!.value)-1};}
export function OperationsCalendar({rentals,onRental,onCalendar}:{rentals:Rental[];onRental:(id:string)=>void;onCalendar:(monthStart:number)=>void}){
  const [month,setMonth]=useState(currentMonth);
  const first=Date.UTC(month.year,month.month,1),last=Date.UTC(month.year,month.month+1,0);
  const lead=(new Date(first).getUTCDay()+6)%7,begin=first-lead*DAY;
  const weeks=Math.ceil((lead+new Date(last).getUTCDate())/7);
  const photographedListings = new Set<string>();
  const today=londonStartOfDay(Date.now());
  const shift=(offset:number)=>{const date=new Date(Date.UTC(month.year,month.month+offset,1));setMonth({year:date.getUTCFullYear(),month:date.getUTCMonth()});};
  return <section className={`${styles.panel} ${styles.calendar}`} aria-label="Operational rental calendar">
    <header><h2>{new Intl.DateTimeFormat("en-GB",{month:"long",year:"numeric",timeZone:"UTC"}).format(first)}</h2><div className={styles.monthControls}><button aria-label="Previous operations month" onClick={()=>shift(-1)}>‹</button><button aria-label="Next operations month" onClick={()=>shift(1)}>›</button><button onClick={()=>setMonth(currentMonth())}>Today</button></div></header>
    <p className={styles.calendarScope}><i/> DB Cinema Web · on hire, confirmed and paid awaiting checks</p>
    <div className={styles.weekdays}>{weekdays.map(day=><span key={day}>{day}</span>)}</div>
    <div className={styles.monthGrid}>{Array.from({length:weeks},(_,week)=>{
      const weekStart=begin+week*7*DAY,weekEnd=weekStart+6*DAY;
      const segments=rentals.flatMap(rental=>groupCalendarLinesByPeriod(rental.calendarLines).flatMap((period,index)=>{
        const from=Math.max(period.start,weekStart,first),to=Math.min(period.end,weekEnd,last);
        if(to<from)return [];
        return [{rental,lines:period.lines,index,periodKey:JSON.stringify([rental._id,period.start,period.end]),start:(from-weekStart)/DAY,end:(to-weekStart)/DAY}];
      })).sort((a,b)=>a.start-b.start||b.end-a.end||a.rental._id.localeCompare(b.rental._id)||a.index-b.index);
      const lanes:number[]=[];
      const events=segments.map(segment=>{let lane=lanes.findIndex(end=>end<segment.start);if(lane<0)lane=lanes.length;lanes[lane]=segment.end;return {...segment,lane};});
      return <div key={weekStart} className={styles.week}>
        <div className={styles.days}>{Array.from({length:7},(_,day)=>{const date=weekStart+day*DAY;return <span key={day} data-outside={date<first||date>last} data-today={date===today}>{new Date(date).getUTCDate()}</span>;})}</div>
        <div className={styles.events} style={{gridTemplateRows:`repeat(${Math.max(lanes.length,1)},23px)`}}>{events.map(event=>{
          const equipmentLines=groupCalendarLinesByListing(event.lines);
          const photos = equipmentLines.filter(line => {
            if (!line.heroImage && !line.imageSources?.length) return false;
            const identity = line.listingId ? `listing:${line.listingId}` : `title:${line.title.trim().toLocaleLowerCase()}`;
            const key = JSON.stringify([event.rental._id, identity]);
            if (photographedListings.has(key)) return false;
            photographedListings.add(key);
            return true;
          });
          const equipment=equipmentLines.map(line=>`${line.qty>1?`${line.qty} × `:""}${rentalTitle(line.title)}`).join(" + ");
          const customer=event.rental.customerName||event.rental.guestEmail||"Rental customer";
          const statusLabel=event.rental.stockReviewPending?"Paid · stock review":event.rental.status==="pending_verification"?"Paid · waiting for verification":event.rental.status==="active"?"On hire":event.rental.status==="confirmed"?"Confirmed":"Awaiting confirmation";
          return <button key={event.periodKey} data-calendar-rental={event.rental._id} data-rental-status={event.rental.status} data-stock-review={event.rental.stockReviewPending||undefined} onClick={()=>onRental(event.rental._id)} style={{gridColumn:`${event.start+1} / ${event.end+2}`,gridRow:event.lane+1}} title={`${statusLabel} · ${equipment} · ${customer}`} aria-label={`${statusLabel}: manage ${equipment} for ${customer}`}><span className={styles.calendarEventContent}>
            {photos.length>0&&<span className={styles.calendarEventImages} aria-label="Booked listing photos">{photos.map(line=><span key={line.listingId??line.title} className={styles.calendarEventImage} data-calendar-listing={line.listingId??line.title} title={`${line.qty} × ${rentalTitle(line.title)}`}><SmartImage fit="cover" src={line.heroImage} fallbackSources={line.imageSources??[]} alt={line.title} className={styles.calendarEventPhoto}/>{line.qty>1&&<i data-calendar-quantity-badge>×{line.qty}</i>}</span>)}</span>}
            <span className={styles.calendarEventLabel}>{statusLabel} · {equipment} · {customer}</span>
          </span></button>;
        })}</div>
      </div>;
    })}</div>
    <button className={styles.calendarLink} onClick={()=>onCalendar(first)}>Open full rental calendar →</button>
  </section>;
}
