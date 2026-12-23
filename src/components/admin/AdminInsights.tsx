"use client";
import {useEffect,useMemo,useState} from "react";
import {usePaginatedQuery,useQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {SmartImage} from "@/components/SmartImage";
import {rentalTitle} from "@/lib/rentalPresentation";
import {SearchConsoleInsights} from "./SearchConsoleInsights";
import {analyticsExportCoverage} from "@/lib/analyticsExportCoverage";
import {combineCashPages} from "@/lib/adminCashReporting";
import type {CheckoutPaymentFriction} from "../../../shared/checkoutDemand";
import styles from "./AdminInsights.module.css";

const utcChartDate = new Intl.DateTimeFormat("en-GB", {month:"short",day:"numeric",timeZone:"UTC"});
const formatGbpPence = (pence:number) => new Intl.NumberFormat("en-GB",{style:"currency",currency:"GBP"}).format(pence/100);

function DailyLine({values, left, bottom, width, height, max, color = "currentColor"}:{
 values: (number | null)[]; left: number; bottom: number; width: number; height: number; max: number; color?: string;
}){
 const points = values.map((value, index) => value === null ? null : [
   left + index * width / Math.max(1, values.length - 1), bottom - value * height / max,
 ]);
 const path = points.flatMap((point, index) => point ? `${points[index-1] ? "L" : "M"}${point.join(" ")}` : []).join(" ");
 return <g stroke={color}>
  <path d={path} fill="none" strokeWidth="2"/>
  {points.map((point,index)=>point&&!points[index-1]&&!points[index+1]&&<circle key={index} cx={point[0]} cy={point[1]} r="2" fill={color}/>)}
 </g>;
}

function Trend({values}:{values:(number|null)[]}){
 const max=Math.max(1,...values.map(value=>value??0));
 return <svg viewBox="0 0 120 34" aria-hidden="true"><DailyLine values={values} left={2} bottom={32} width={116} height={30} max={max}/></svg>;
}

function checkoutOutcomeRows(report: { paymentHandoffs: number; inactiveBeforePayment: number; recoveredPayments?: number; recentBeforePayment?: number }): [string, number][] {
 const rows: [string, number | undefined][] = [
   ["Payment handoffs", report.paymentHandoffs],
   ["Existing payments recovered", report.recoveredPayments],
   ["Recent without outcome", report.recentBeforePayment],
   ["Inactive before handoff", report.inactiveBeforePayment],
 ];
 return rows.filter((row): row is [string, number] => typeof row[1] === "number");
}

function paymentFrictionRows(report: CheckoutPaymentFriction): [string, number][] {
 return [
  ["Reached payment or recovered an existing payment", report.reachedPayment],
  ["Still recent without a handoff", report.recent],
  ["Inactive before handoff", report.inactive],
 ];
}

type EquipmentActivityRow = {
 listingId:string|null;
 title:string;
 adds:number|null;
 opens:number|null;
 units?:number;
 browserActivity?: { opened: number; addedAfterOpen: number } | null;
 marketingOnly:boolean|null;
 heroImage:string|null;
 imageSources:string[];
};

export function AdminInsights({token,onInventory}:{token:string;onInventory:()=>void}){
 const [days,setDays]=useState(30),[now,setNow]=useState(()=>Date.now()),[allEquipment,setAllEquipment]=useState(false),[allSearches,setAllSearches]=useState(false),[equipmentView,setEquipmentView]=useState<"cart"|"opens">("cart");
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(timer)},[]);
 const data=useQuery(api.analytics.insights,{token,days,now});
 const demand=useQuery(api.analytics.cartDemand,{token,days,now});
 const [cashNow,setCashNow]=useState(now);
 const cashPages=usePaginatedQuery(api.analytics.verifiedCashPage,{token,now:cashNow},{initialNumItems:5});
 useEffect(()=>{
  if(cashPages.status!=="Exhausted")return;
  const timer=setInterval(()=>setCashNow(Date.now()),60000);return()=>clearInterval(timer);
 },[cashPages.status]);
 useEffect(()=>{if(cashPages.status==="CanLoadMore")cashPages.loadMore(5)},[cashPages.status,cashPages.loadMore]);
 const cashReport=useMemo(()=>cashPages.status==="LoadingFirstPage"?undefined:
  combineCashPages(cashPages.results,cashNow,cashPages.status==="Exhausted"),[cashPages.results,cashPages.status,cashNow]);
 if(!data)return <p className={styles.state} aria-busy="true">Loading website insights…</p>;
 if(!data.authorized)return <p className={styles.state} role="alert">Unlock the admin panel to view insights.</p>;
 const searchActivityCount=Number(data.terms.length>0)+Number(data.tags.length>0)+Number(data.pages.length>0);
 const hasSearchActivity=searchActivityCount>0;
 const journey=data.journey;
 const hasUnmetDemand=!!journey&&(journey.unavailable.length>0||journey.replacements.length>0);
 const checkoutAttempts=journey?.observedAttempts;
 const paymentFriction=journey?.paymentFriction;
 const searchOutcomes=data.searchOutcomes;
 const searchBreakdown=searchOutcomes && searchOutcomes.completed>0 ? [
   {label:"Visible matches",count:Math.max(0,searchOutcomes.completed-searchOutcomes.noResults)},
   {label:"No catalogue matches",count:Math.max(0,searchOutcomes.noResults-(data.filteredNoResults??0))},
   {label:"Hidden by filters",count:Math.max(0,data.filteredNoResults??0)},
 ] : [];
 const legacyCheckouts=journey?.legacySessions ?? journey;
 const trafficDays = data.series.map(day => ({...day, coverage: day.coverage ?? (data.eventsPartial ? "unavailable" : "complete")}));
 const observedTraffic = trafficDays.filter(day => day.coverage === "complete");
 const trafficValues = (field: "visitors"|"adds"|"clicks") => trafficDays.map(day => day.coverage === "complete" ? (day[field]??0) : null);
 const equipmentRows:EquipmentActivityRow[]=equipmentView==="cart"
  ? data.top
  : data.topOpened ?? [];
 const equipmentMax=Math.max(1,...equipmentRows.map(row=>(equipmentView==="cart"?row.adds:row.opens)??0));
 const maxChart=Math.max(1,...observedTraffic.flatMap(row=>[row.visitors,row.adds,row.clicks??0]));
 const exportReport=()=>{
   const checkoutRows = ([["Checkout attempts", checkoutAttempts], ["Earlier browser-based checkout estimates", legacyCheckouts]] as const).flatMap(([label, report]) => report ? [
     [label,"Opened",report.checkoutSessions,""],
     ...checkoutOutcomeRows(report).map(([outcome,count])=>[label,outcome,count,""]),
     ...report.stageReach.map(([stage,count])=>[label,`Reached: ${stage}`,count,""]),
     ...report.exitStages.map(([stage,count])=>[label,stage,count,""]),
   ] : []);
   if (paymentFriction && checkoutAttempts?.checkoutSessions) {
     checkoutRows.push(
       ["Payment start issues","Attempts affected",paymentFriction.affected,""],
       ...paymentFrictionRows(paymentFriction).map(([label,count])=>["Payment start issues",label,count,""]),
     );
   }
   const dailyRows = trafficDays.flatMap(day => day.coverage === "complete" ? [
     ["Daily opted-in browsers",day.date,day.visitors,""], ["Daily listing opens",day.date,day.clicks,""], ["Daily cart additions",day.date,day.adds,""],
   ] : [["Daily coverage",day.date,day.coverage === "partial" ? "Partial day" : "No daily data",""]]);
   const rows=[['Section','Name','Count','Units'],['Summary','Opted-in browsers',data.uniqueVisitors,''],['Summary','Page views',data.pageViews,''],['Summary','Listing opens',data.listingOpens??0,''],['Summary','Equipment searches',data.searchCount,''],['Summary','Cart additions',data.cartAdds,''],['Summary','Paid bookings',data.purchases,''],['Summary','Connected Gaffer calls',data.gaffer,''],['Summary','Payment requests (events)',data.checkouts,''],['Summary','Active memberships',data.membership.active,''],...(data.topOpened??[]).map(row=>['Listing opens',row.title,row.opens,'']),...data.top.map(row=>['Cart additions',row.title,row.adds,row.units]),...data.searches.map(([name,count])=>['Searches',name,count,'']),...data.misses.map(([name,count])=>['No-result searches',name,count,'']),...data.pages.map(([name,count])=>['Page visitors',name,count,'']),...dailyRows,...(journey?.unavailable ?? []).map(row=>['Unavailable requests',row.title,row.requests,row.units]),...(journey?.replacements ?? []).map(row=>['Accepted replacements',row.title+' → '+row.replacementTitle,row.count,row.units]),...checkoutRows];
   rows.splice(1,0,...analyticsExportCoverage(data.eventsPartial,data.purchasesPartial));
   if (!data.eventsPartial) for (const row of data.topOpened ?? []) {
     if (!row.browserActivity) continue;
     rows.push(["Listing open to basket", row.title, row.browserActivity.addedAfterOpen, `${row.browserActivity.opened} browsers opened`]);
   }
   if (data.searchOutcomes?.completed) {
     rows.push(
       ["Recorded search outcomes","Completed searches",data.searchOutcomes.completed,""],
       ["Recorded search outcomes","Searches with no results",data.searchOutcomes.noResults,""],
       ...searchBreakdown.map(row=>["Recorded search outcomes",row.label,row.count,""]),
     );
   }
   for (const [term,count] of data.filteredSearches ?? []) rows.push(["Searches hidden by filters",term,count,""]);
   // Quote every field and neutralise spreadsheet formulas in customer search text.
   const csv=rows.map(row=>row.map(cell=>'"'+String(cell).replace(/^[=+@-]/,"'").replaceAll('"','""')+'"').join(',')).join('\r\n');
   const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download=`db-cinema-insights-${days}days.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const rankings=(rows:[string,number][],empty:string)=>{const max=Math.max(1,...rows.map(row=>row[1]));return rows.length?<ol className={styles.rankings}>{rows.map(([name,count],i)=><li key={`${i}:${name}`}><span>{i+1}</span><strong title={name}>{name}</strong><i><b style={{width:`${count*100/max}%`}}/></i><em>{count}</em></li>)}</ol>:<p className={styles.empty}>{empty}</p>};
 return <section className={styles.insights} aria-label="Website insights">
  <header className={styles.heading}><div><h1>Insights &amp; Demand</h1><p>Understand what customers want and where bookings begin.</p></div><div className={styles.actions}><label><span className={styles.sr}>Reporting period</span><select value={days} onChange={event=>setDays(Number(event.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select></label><button onClick={exportReport}>↓ &nbsp; Export report</button></div></header>
  <div className={styles.dataContext}>
   <p className={styles.scope}>Anonymous site activity · consent required · known bots filtered</p>
   <details className={styles.dataNotes}><summary>About these numbers</summary><p>On-site counts include only browsers that accepted analytics consent. Browser IDs are anonymous, not people. Known automation and marked admin browsers are removed; undetected bots may remain. Open-to-basket counts browsers that opened a listing and later added it within the selected period. Daily charts use UTC.</p></details>
  </div>
  {data.eventsPartial && <p role="status" className={styles.scope}>Traffic: latest 20,000 events in this period; counts may be incomplete.</p>}
  {data.purchasesPartial && <p role="status" className={styles.scope}>Paid bookings: latest 10,000 payment records checked; count may be incomplete.</p>}
  <SearchConsoleInsights token={token} days={days}/>
  <div className={styles.metrics}>{[{label:"Page views",value:data.pageViews,note:"Customer page loads and navigation"},{label:"Listing opens",value:data.listingOpens??0,note:"Gear cards opened after consent",trend:"clicks"},{label:"Equipment searches",value:data.searchCount,note:"Recorded search events, including older records"},{label:"Consented browsers",value:data.uniqueVisitors,note:"Anonymous browser IDs · opted in",trend:"visitors"},{label:"Cart additions",value:data.cartAdds,note:"Includes marketing-only equipment",trend:"adds"},{label:"Paid bookings",value:data.purchases,note:"Payment proof recorded · card or account credit"},{label:"Active members",value:data.membership.active,note:"Current account entitlements"},{label:"Gaffer conversations",value:data.gaffer,note:"Connected website voice calls"}].map(metric=><div key={metric.label}><span>{metric.label}</span><strong>{metric.value.toLocaleString("en-GB")}</strong><small>{metric.note}</small>{metric.trend&&<Trend values={trafficValues(metric.trend as "adds"|"visitors"|"clicks")}/>}</div>)}</div>
  <section className={`${styles.panel} ${styles.receipts}`} aria-label="Rental payment accounting">
   <header><h2>Paid rental receipts</h2><span>Last 6 months</span></header>
   <div className={styles.receiptTotals}>
    <div><span>Rental cash after refunds · transaction month</span><strong>{cashReport&&!cashReport.truncated&&!cashReport.incompleteBookings&&!cashReport.undated.count ? formatGbpPence(cashReport.months.reduce((sum,month)=>sum+month.cashPence,0)) : "—"}</strong></div>
    <div><span>Account credit applied · not cash</span><strong>{cashReport&&!cashReport.credit.incomplete ? formatGbpPence(cashReport.credit.pence) : "—"}</strong></div>
   </div>
   <p className={styles.subtitle}>Cash follows the transaction month. Refundable security is excluded. Account credit follows the booking’s first paid month.</p>
   {!cashReport&&<p className={styles.state} aria-busy="true">Loading verified cash totals…</p>}
   {cashReport&&(cashReport.truncated||cashReport.incompleteBookings>0||cashReport.undated.count>0)&&<p className={styles.state} role="status">Cash totals need reconciliation before they can be shown.</p>}
   {cashReport?.credit.incomplete&&<p className={styles.state} role="status">Account credit needs reconciliation.</p>}
  </section>
  <div className={styles.central}><section className={`${styles.panel} ${styles.equipment}`}><header><h2>{equipmentView==="cart"?"Equipment added to cart":"Most opened listings"}</h2><div className={styles.legend} role="group" aria-label="Equipment activity"><button type="button" aria-pressed={equipmentView==="cart"} onClick={()=>{setEquipmentView("cart");setAllEquipment(false)}}>Added</button><button type="button" aria-pressed={equipmentView==="opens"} onClick={()=>{setEquipmentView("opens");setAllEquipment(false)}}>Opened</button></div></header><div className={styles.equipmentRows}>{(allEquipment?equipmentRows:equipmentRows.slice(0,5)).map(row=>{const amount=(equipmentView==="cart"?row.adds:row.opens)??0;const relatedCount=equipmentView==="cart"?row.opens:row.adds;return <article key={row.listingId??row.title}>{row.heroImage||row.imageSources?.length?<SmartImage fit="contain" className={styles.equipmentPhoto} src={row.heroImage} fallbackSources={row.imageSources} alt={row.title}/>:<div className={styles.equipmentPhotoPlaceholder} aria-label={`No photo for ${row.title}`}>No photo</div>}<div><h3 title={row.title}>{rentalTitle(row.title)}</h3><small data-marketing={row.marketingOnly===true}><i/>{row.marketingOnly===true?"Marketing only":row.marketingOnly===false?"Rental listing":"Listing status unknown"}</small>{row.listingId && Number.isSafeInteger(relatedCount) && <small className="block" data-testid="equipment-related-count">{relatedCount} {equipmentView==="cart"?"opens":"basket adds"}</small>}{equipmentView==="opens" && !data.eventsPartial && row.browserActivity && <small className={styles.browserSequence} data-testid="equipment-browser-sequence"><strong>{row.browserActivity.addedAfterOpen} of {row.browserActivity.opened}</strong> browsers added after opening</small>}</div><div className={styles.bar}><i style={{width:`${amount*100/equipmentMax}%`}}/></div><strong>{amount}</strong><span>{equipmentView==="cart"?row.units:"clicks"}</span></article>})}</div>{!equipmentRows.length&&<p className={styles.empty}>{equipmentView==="cart"?"No cart additions recorded in this period.":"No listing opens recorded in this period."}</p>}{equipmentRows.length>5 && <button className={styles.link} aria-expanded={allEquipment} onClick={()=>setAllEquipment(value=>!value)}>{allEquipment?"Show fewer items":"Show more equipment"} &nbsp; →</button>}</section>
   <div className={styles.right}>
    <section className={`${styles.panel} ${styles.chart}`} aria-label="Daily opted-in browsing and cart activity">
      <header><h2>Opted-in browsing &amp; cart activity</h2><div className={styles.legend}><span data-series="visitors"><i/>Browsers</span><span data-series="clicks"><i/>Listing opens</span><span data-series="adds"><i/>Cart adds</span></div></header>
     {observedTraffic.length ? <svg viewBox="0 0 560 185" role="img" aria-label="Daily opted-in browser IDs, listing opens, and cart additions">
      <title>Daily activity over the last {days} days</title>
      {[0,1,2,3].map(i=><g key={i}><line x1="30" x2="550" y1={20+i*45} y2={20+i*45} stroke="#ffffff12"/><text x="1" y={24+i*45} fill="#b2b0a8" fontSize="10">{Math.round(maxChart*(3-i)/3)}</text></g>)}
      <DailyLine values={trafficValues("visitors")} left={30} bottom={155} width={520} height={135} max={maxChart} color="#8fcea0"/>
      <DailyLine values={trafficValues("clicks")} left={30} bottom={155} width={520} height={135} max={maxChart} color="#e4c078"/>
      <DailyLine values={trafficValues("adds")} left={30} bottom={155} width={520} height={135} max={maxChart} color="#c99978"/>
      {trafficDays.map((day,index)=>{
       const last = trafficDays.length - 1;
       if (index !== 0 && index !== Math.floor(last / 2) && index !== last) return null;
       return <text key={day.date} x={30 + index * 520 / Math.max(1,last)} y="178" fill="#b2b0a8" fontSize="16"
        textAnchor={index === 0 ? "start" : index === last ? "end" : "middle"}>
        {utcChartDate.format(new Date(day.date))}
       </text>;
      })}
     </svg> : <p className={styles.empty}>No complete daily counts in this report.</p>}
     {data.eventsPartial && <p className={styles.subtitle}>Incomplete days are left blank in the chart.</p>}
     {!!trafficDays.length && <details className={styles.dailyCoverage}>
      <summary>Daily counts</summary>
      <table>
       <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Browsers</th><th scope="col">Listing opens</th><th scope="col">Cart additions</th></tr></thead>
       <tbody>{trafficDays.map(day=><tr key={day.date}><th scope="row">{day.date}</th>
        {day.coverage === "complete" ? <><td>{day.visitors}</td><td>{day.clicks}</td><td>{day.adds}</td></> :
          <td colSpan={3}>{day.coverage === "partial" ? "Partial day" : "No daily data"}</td>}
       </tr>)}</tbody>
      </table>
     </details>}
    </section>
   <section className={`${styles.panel} ${styles.memberships}`}><h2>Memberships</h2><div className={styles.memberGrid}><div className={styles.memberNumbers}><div><strong>{data.membership.active}</strong><span>Active<br/>members</span></div><div><strong>{data.membership.new}</strong><span>New in<br/>period</span></div><div><strong>{data.membership.scheduledCancellations}</strong><span>Scheduled<br/>cancellations</span></div></div><div className={styles.tiers}>{data.membership.tiers.map(([tier,count])=><div key={tier}><span>{tier}</span><i><b style={{width:`${count*100/Math.max(1,data.membership.active)}%`}}/></i><strong>{count}</strong></div>)}{!data.membership.tiers.length&&<p className={styles.empty}>No active memberships.</p>}</div></div></section></div>
  </div>
  <div className={styles.bottom}><section className={styles.panel}><h2>Popular searches &amp; tags</h2>{rankings(allSearches?data.searches:data.searches.slice(0,5),"No search terms recorded yet.")}<button className={styles.link} onClick={()=>setAllSearches(value=>!value)}>{allSearches?"Show fewer searches":"View recorded searches"} →</button></section><section className={styles.panel} aria-labelledby="insights-search-demand">
    <h2 id="insights-search-demand">Unmet demand</h2>
    <div className={styles.demandSummary}><strong>{data.noResults.toLocaleString("en-GB")}</strong><span>Searches with no catalogue matches</span></div>
    <p className={styles.subtitle} data-testid="search-outcome-rate">{searchOutcomes?.completed ? `${Math.round(searchOutcomes.noResults/searchOutcomes.completed*100)}% of ${searchOutcomes.completed.toLocaleString("en-GB")} searches with a recorded outcome had no visible results` : "Search outcome rate unavailable for this period"}</p>
    {!!searchBreakdown.length && <div className={styles.searchBreakdown} aria-label="Recorded search outcomes">
      <div className={styles.searchSegments} aria-hidden="true">{searchBreakdown.map((row,index)=>row.count>0&&<i key={row.label} data-outcome={index} style={{flexGrow:row.count}}/>)}</div>
      <dl>{searchBreakdown.map(row=><div key={row.label}><dt>{row.label}</dt><dd>{row.count.toLocaleString("en-GB")}</dd></div>)}</dl>
    </div>}
    <p className={styles.subtitle}>Inventory demand below excludes searches hidden by filters.</p>
    {rankings(data.misses.slice(0,5),"No unsuccessful searches recorded.")}
    {!!data.filteredSearches?.length && <details className={styles.dataNotes}>
      <summary>Searches hidden by filters</summary>
      <p>These searches matched catalogue items that the selected filters hid.</p>
      {rankings(data.filteredSearches.slice(0,5),"No filtered searches recorded.")}
    </details>}
    <button className={styles.link} onClick={onInventory}>Review inventory &amp; demand →</button>
   </section><section className={styles.panel}><h2>Gaffer &amp; website activity</h2><div className={styles.activity}>{[["Connected Gaffer calls",data.gaffer],["Payment requests",data.checkouts],["Interest registrations",data.interest]].map(([label,count])=><div key={label}><strong>{count}</strong><div><span>{label}</span><i><b style={{width:`${Number(count)*100/Math.max(1,data.gaffer,data.checkouts,data.interest)}%`}}/></i></div></div>)}</div><p className={styles.subtitle}>Payment requests count clicks to continue to payment, including retries. See checkout outcomes for counts by attempt.</p></section></div>
  {journey && <section className={styles.panel} aria-label="Unmet demand and checkout journey"><header><h2>Demand &amp; checkout outcomes</h2><span>Recorded site activity</span></header><div className={hasUnmetDemand?styles.outcomes:`${styles.outcomes} ${styles.outcomesNoDemand}`}>
    <section className={styles.checkoutOutcome}><h3>Checkout drop-off</h3>
      {checkoutAttempts && <div className={styles.journeyTotals}><div><strong>{checkoutAttempts.checkoutSessions}</strong><span>Checkout attempts</span></div>{checkoutOutcomeRows(checkoutAttempts).map(([label,count])=><div key={label}><strong>{count}</strong><span>{label}</span></div>)}</div>}
      {!!checkoutAttempts?.checkoutSessions && <div className={styles.checkoutDiagnostics}>
      {checkoutAttempts.stageReach?.length > 0 && <div className={styles.stageReach} aria-label="Checkout progress checkpoints">
        <h4>Checkout progress</h4>
        {checkoutAttempts.stageReach.map(([stage,count])=><div className={styles.stageReachRow} key={stage}>
          <div><span>{stage}</span><strong>{count.toLocaleString("en-GB")} <small>{Math.round(count * 100 / checkoutAttempts.checkoutSessions)}%</small></strong></div>
          <i aria-hidden="true"><b style={{width:`${Math.min(100,count*100/checkoutAttempts.checkoutSessions)}%`}}/></i>
        </div>)}
        <p>Percent of observed checkout attempts reaching each step.</p>
      </div>}
      {paymentFriction && <section className={styles.paymentFriction} aria-label="Payment start issues">
        <header><h4>Payment start issues</h4><strong>{paymentFriction.affected.toLocaleString("en-GB")} of {checkoutAttempts.checkoutSessions.toLocaleString("en-GB")}</strong></header>
        <p>{paymentFriction.affected ? "Attempts where payment could not start at least once." : "No recorded payment start failures."}{data.eventsPartial ? " Counts cover the sampled events." : ""}</p>
        {paymentFriction.affected > 0 && <dl>
          {paymentFrictionRows(paymentFriction).map(([label,count])=><div key={label}>
            <dt>{label}</dt><dd>{count.toLocaleString("en-GB")}</dd>
          </div>)}
        </dl>}
      </section>}
      </div>}
      {checkoutAttempts && rankings(checkoutAttempts.exitStages,"No attempts inactive before handoff.")}
      <p>Attempts use anonymous checkout IDs. No payment handoff after 30 minutes counts as inactive. Paid bookings are verified receipts and are not joined to these attempts.</p>
      {!!legacyCheckouts?.checkoutSessions && <details className={styles.legacyCheckouts}>
        <summary>Earlier browser-based estimates</summary>
        <p>{legacyCheckouts.checkoutSessions.toLocaleString("en-GB")} checkouts · {checkoutOutcomeRows(legacyCheckouts).map(([label,count])=>`${count.toLocaleString("en-GB")} ${label.toLowerCase()}`).join(" · ")}</p>
      </details>}
    </section>
    {(journey.unavailable.length>0 || journey.replacements.length>0) ? <div className={styles.outcomesDemand}>
      {journey.unavailable.length>0 && <section><h3>Unavailable equipment requested</h3><p>Unique equipment, dates and quantity per browser day.</p>{rankings(journey.unavailable.map(row=>[row.title,row.requests]),"No unavailable requests recorded yet.")}<button className={styles.link} onClick={onInventory}>Review inventory →</button></section>}
      {journey.replacements.length>0 && <section><h3>Accepted alternatives</h3><p>Successful basket switches or separate additions.</p>{rankings(journey.replacements.map(row=>[row.title+' → '+row.replacementTitle,row.count]),"No accepted alternatives recorded yet.")}</section>}
    </div> : <p className={styles.outcomesEmpty}>No unavailable requests or accepted alternatives in this period.</p>}
  </div></section>}
  {demand?.authorized && <section className={styles.panel} aria-label="Detailed equipment demand">
   <h2>Cart additions &amp; interest demand</h2>
   <p className={styles.subtitle}>{demand.total} recorded actions · includes marketing-only interest</p>
   {demand.partial && <p role="status" className={styles.subtitle}>Counts cover the latest 10,000 actions of each type. Incomplete days are left blank.</p>}
   {demand.series.some(day=>day.coverage === "complete" || (!day.coverage && !demand.partial)) ?
    <svg className={styles.demandChart} viewBox="0 0 560 160" role="img" aria-label="Daily equipment demand and units">
     <title>Daily demand actions and requested units</title>
     {(["count","units"] as const).map((field,index)=>{
       const values=demand.series.map(day=>day.coverage === "complete" || (!day.coverage && !demand.partial) ? day[field] : null);
       const max=Math.max(1,...demand.series.flatMap(day=>day.coverage === "complete" || (!day.coverage && !demand.partial) ? [day.count,day.units] : []));
       return <DailyLine key={field} values={values} left={15} bottom={145} width={530} height={130} max={max} color={index?"#8fcea0":"#c99978"}/>;
     })}
    </svg> : <p className={styles.empty}>No complete daily demand counts in this report.</p>}
   <p className={styles.subtitle}>Copper: actions · green: requested units</p>
   <div className={styles.demandTable}><table><thead><tr><th>Equipment</th><th>Cart adds</th><th>Interest</th><th>Units</th></tr></thead>
    <tbody>{demand.top.map(row=><tr key={row.listingId??row.title}><td>{row.title}</td><td>{row.cartAdds}</td><td>{row.interestRequests}</td><td>{row.units}</td></tr>)}</tbody>
   </table></div>
   {!demand.top.length&&<p className={styles.empty}>No demand recorded in this period.</p>}
  </section>}
  <details className={styles.activityReports} aria-label="Search and page activity" open={hasSearchActivity}>
   <summary><span>Search &amp; page activity</span><em>{hasSearchActivity?`${searchActivityCount} report${searchActivityCount===1?"":"s"}`:"No activity this period"}</em></summary>
   {hasSearchActivity?<div className={styles.activityGrid}>
    <section className={`${styles.panel} ${data.terms.length?"":styles.emptyPanel}`}><h2>Search terms</h2>{rankings(data.terms,"No text searches recorded.")}</section><section className={`${styles.panel} ${data.tags.length?"":styles.emptyPanel}`}><h2>Category tags</h2>{rankings(data.tags,"No category selections recorded.")}</section>
    <section className={`${styles.panel} ${styles.pages} ${data.pages.length?"":styles.emptyPanel}`}><h2>Pages by unique browsers</h2>{rankings(data.pages,"No identifiable page sessions recorded.")}</section>
   </div>:<p className={styles.activityEmpty}>Search terms, category picks and identifiable page visits will appear here when recorded.</p>}
  </details>
 </section>;
}
