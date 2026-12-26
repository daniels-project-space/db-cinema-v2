import { DAY_MS, DEFAULT_OPENING_HOURS, OPENING_HOURS_RANGE, londonFormatter } from "./londonTime";
/** Rental dates are UTC-midnight labels, clocks are Europe/London civil time.
 * Reject nonexistent or ambiguous clocks rather than guessing a DST offset. */
export const STOCK_DAY = DAY_MS;
/** Pickup/return/delivery windows. Slots are derived from the windows. */
export const HOURS_WINDOWS = DEFAULT_OPENING_HOURS;
/** Used by both the form and the server; all agreed slots use London local time. */
export function isAllowedReturnTime(time: string) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && HOURS_WINDOWS.some(w => time >= w.opens && time <= w.closes);
}
export const HOURS_LABEL = `${OPENING_HOURS_RANGE}, daily`;
export const HOURS_SENTENCE = `${OPENING_HOURS_RANGE}, every day`;
export const RENTAL_TIME_SLOTS = HOURS_WINDOWS.flatMap(({ opens, closes }) => {
  const out: string[] = [];
  for (let h = Number(opens.slice(0, 2)); h <= Number(closes.slice(0, 2)); h++)
    out.push(`${String(h).padStart(2, "0")}:00`);
  return out;
});

/** Keep an already-selected valid clock alongside the standard hourly choices. */
export function rentalTimeOptions(selected?: string | null) {
  return selected && isAllowedReturnTime(selected) && !RENTAL_TIME_SLOTS.includes(selected)
    ? [...RENTAL_TIME_SLOTS, selected].sort()
    : RENTAL_TIME_SLOTS;
}

const london = londonFormatter("en-GB", {year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function parts(at:number) {
 const p=Object.fromEntries(london.formatToParts(new Date(at)).map(x=>[x.type,Number(x.value)]));
 return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute);
}
export function dateLabel(at:number):number {
 if(!Number.isSafeInteger(at))throw Error("Invalid rental date");
 const d=new Date(at), label=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate());
 if(!Number.isFinite(label))throw Error("Invalid rental date");
 return label;
}
export function londonRentalInstant(day:number,time:string):number {
 if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error("Invalid rental time");
 const label=dateLabel(day), [h,m]=time.split(":").map(Number),wall=label+(h*60+m)*60000;
 const offsets=new Set([-STOCK_DAY,0,STOCK_DAY].map(delta=>parts(wall+delta)-(wall+delta)));
 const matches=[...offsets].map(offset=>wall-offset).filter(at=>parts(at)===wall);
 if(matches.length!==1)throw Error("This London time is ambiguous or does not exist. Choose another time.");
 return matches[0];
}
export type ScheduledReturnEstimate = { source: "scheduled_return"; scheduledAt: number };
/**
 * Return one auditable estimate only when every booked line has the same
 * exact London return slot. A mixed or date-only schedule cannot safely be
 * represented as one physical return time.
 */
export function scheduledReturnEstimateAt(booking: {
  lineItems?: { end: number; returnTime?: string | null }[];
  returnTime?: string | null;
}): ScheduledReturnEstimate | null {
  if (!Array.isArray(booking.lineItems) || booking.lineItems.length === 0) return null;
  try {
    const scheduled = booking.lineItems.map(line => {
      const time = line.returnTime === undefined ? booking.returnTime : line.returnTime;
      if (typeof time !== "string") throw Error("A precise return slot is not recorded for every item.");
      return londonRentalInstant(line.end, time);
    });
    if (scheduled.some(at => at !== scheduled[0])) return null;
    return { source: "scheduled_return", scheduledAt: scheduled[0] };
  } catch {
    return null;
  }
}
export function verificationPickupInstants(booking: {lineItems?: {start:number;pickupTime?:string|null}[];pickupTime?:string|null}): number[] | null {
 if(!Array.isArray(booking.lineItems)||!booking.lineItems.length)return null;
 try{return booking.lineItems.map(line=>{
  const time=line.pickupTime===undefined?booking.pickupTime:line.pickupTime;
  if(typeof time!=="string")throw Error("Pickup time required");
  return londonRentalInstant(line.start,time);
 });}catch{return null;}
}
export type RentalWindowInput={start:number;end:number;pickupTime?:string|null;returnTime?:string|null};

/** Date-only rentals may carry absent, null, or empty legacy time fields. */
export function sameRentalSchedule<T extends number | string>(
  first: { start: T; end: T; pickupTime?: string | null; returnTime?: string | null },
  second: { start: T; end: T; pickupTime?: string | null; returnTime?: string | null },
): boolean {
  return first.start === second.start && first.end === second.end &&
    (first.pickupTime || null) === (second.pickupTime || null) &&
    (first.returnTime || null) === (second.returnTime || null);
}
export function rentalWindow(input:RentalWindowInput, precise=true, resolveInstant=londonRentalInstant):{start:number;end:number;endExclusive:true} {
 const first=dateLabel(input.start),last=dateLabel(input.end);
 if(last<first||last-first>365*STOCK_DAY)throw Error("Invalid rental date range");
 // Validate supplied clocks even when the source has not qualified precision.
 const pickup=input.pickupTime!=null&&input.pickupTime!==""?resolveInstant(first,input.pickupTime):null;
 const returned=input.returnTime!=null&&input.returnTime!==""?resolveInstant(last,input.returnTime):null;
 if(pickup!==null&&returned!==null&&returned<=pickup)throw Error("Return must be after pickup");
 const start=(precise?pickup:null)??resolveInstant(first,"00:00");
 const end=(precise?returned:null)??resolveInstant(last+STOCK_DAY,"00:00");
 if(end<=start)throw Error("Return must be after pickup");
 return {start,end,endExclusive:true};
}
export function bookingStockLines<T extends RentalWindowInput>(booking:{lineItems:T[];pickupTime?:string|null;returnTime?:string|null}):T[] {
 return booking.lineItems.map(line=>({...line,pickupTime:line.pickupTime===undefined?booking.pickupTime:line.pickupTime,returnTime:line.returnTime===undefined?booking.returnTime:line.returnTime}));
}

export function rentalReturnRecord(booking: {
  status: string;
  actualReturnedAt?: number | null;
  returnDecision?: { actualReturnedAt?: number; returnTimeEstimate?: { scheduledAt: number } } | null;
}, now = Date.now()) {
  if (booking.status !== "returned") return null;
  const at = booking.actualReturnedAt ?? booking.returnDecision?.actualReturnedAt;
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at <= 0 || at > now) return null;
  return { at, estimated: booking.returnDecision?.returnTimeEstimate?.scheduledAt === at };
}
