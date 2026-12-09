"use client";
import {useEffect,useState} from "react";
import {useQuery} from "convex/react";
import {api} from "@cvx/_generated/api";
import {SmartImage} from "@/components/SmartImage";
import {rentalTitle} from "@/lib/rentalPresentation";
import {SearchConsoleInsights} from "./SearchConsoleInsights";
import {analyticsExportCoverage} from "@/lib/analyticsExportCoverage";
import styles from "./AdminInsights.module.css";

const utcChartDate = new Intl.DateTimeFormat("en-GB", {month:"short",day:"numeric",timeZone:"UTC"});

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

export function AdminInsights({token,onInventory}:{token:string;onInventory:()=>void}){
 const [days,setDays]=useState(30),[now,setNow]=useState(()=>Date.now()),[allEquipment,setAllEquipment]=useState(false),[allSearches,setAllSearches]=useState(false);
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),60000);return()=>clearInterval(timer)},[]);
 const data=useQuery(api.analytics.insights,{token,days,now});
 const demand=useQuery(api.analytics.cartDemand,{token,days,now});
 if(!data)return <p className={styles.state} aria-busy="true">Loading website insights…</p>;
 if(!data.authorized)return <p className={styles.state} role="alert">Unlock the admin panel to view insights.</p>;
 const journey=data.journey;
 const checkoutAttempts=journey?.observedAttempts;
 const legacyCheckouts=journey?.legacySessions ?? journey;
 const trafficDays = data.series.map(day => ({...day, coverage: day.coverage ?? (data.eventsPartial ? "unavailable" : "complete")}));
 const observedTraffic = trafficDays.filter(day => day.coverage === "complete");
 const trafficValues = (field: "visitors"|"adds") => trafficDays.map(day => day.coverage === "complete" ? day[field] : null);
 const maxAdds=Math.max(1,...data.top.map(row=>row.adds)),maxChart=Math.max(1,...observedTraffic.flatMap(row=>[row.visitors,row.adds]));
 const exportReport=()=>{
   const checkoutRows = ([["Checkout attempts", checkoutAttempts], ["Earlier browser-based checkout estimates", legacyCheckouts]] as const).flatMap(([label, report]) => report ? [
     [label,"Opened",report.checkoutSessions,""],
     ...checkoutOutcomeRows(report).map(([outcome,count])=>[label,outcome,count,""]),
     ...report.exitStages.map(([stage,count])=>[label,stage,count,""]),
   ] : []);
   const dailyRows = trafficDays.flatMap(day => day.coverage === "complete" ? [
     ["Daily visitors",day.date,day.visitors,""], ["Daily cart additions",day.date,day.adds,""],
   ] : [["Daily coverage",day.date,day.coverage === "partial" ? "Partial day" : "No daily data",""]]);
   const rows=[['Section','Name','Count','Units'],['Summary','Unique browsers',data.uniqueVisitors,''],['Summary','Page views',data.pageViews,''],['Summary','Equipment searches',data.searchCount,''],['Summary','Cart additions',data.cartAdds,''],['Summary','Paid bookings',data.purchases,''],['Summary','Connected Gaffer calls',data.gaffer,''],['Summary','Active memberships',data.membership.active,''],...data.top.map(row=>['Cart additions',row.title,row.adds,row.units]),...data.searches.map(([name,count])=>['Searches',name,count,'']),...data.misses.map(([name,count])=>['No-result searches',name,count,'']),...data.pages.map(([name,count])=>['Page visitors',name,count,'']),...dailyRows,...(journey?.unavailable ?? []).map(row=>['Unavailable requests',row.title,row.requests,row.units]),...(journey?.replacements ?? []).map(row=>['Accepted replacements',row.title+' → '+row.replacementTitle,row.count,row.units]),...checkoutRows];
   rows.splice(1,0,...analyticsExportCoverage(data.eventsPartial,data.purchasesPartial));
   // Quote every field and neutralise spreadsheet formulas in customer search text.
   const csv=rows.map(row=>row.map(cell=>'"'+String(cell).replace(/^[=+@-]/,"'").replaceAll('"','""')+'"').join(',')).join('\r\n');
   const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download=`db-cinema-insights-${days}days.csv`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };
 const rankings=(rows:[string,number][],empty:string)=>{const max=Math.max(1,...rows.map(row=>row[1]));return rows.length?<ol className={styles.rankings}>{rows.map(([name,count],i)=><li key={`${i}:${name}`}><span>{i+1}</span><strong title={name}>{name}</strong><i><b style={{width:`${count*100/max}%`}}/></i><em>{count}</em></li>)}</ol>:<p className={styles.empty}>{empty}</p>};
 return <section className={styles.insights} aria-label="Website insights">
  <header className={styles.heading}><div><h1>Insights &amp; Demand</h1><p>Understand what customers want and where bookings begin.</p></div><div className={styles.actions}><label><span className={styles.sr}>Reporting period</span><select value={days} onChange={event=>setDays(Number(event.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select></label><button onClick={exportReport}>↓ &nbsp; Export report</button></div></header>
  <p className={styles.scope}>First-party activity · unique visitors are anonymous browser IDs, not individual people · known automation and marked admin browsers are filtered, but undetected bots may remain · daily chart in UTC</p>
  {data.eventsPartial && <p role="status" className={styles.scope}>Traffic: latest 20,000 events in this period; counts may be incomplete.</p>}
  {data.purchasesPartial && <p role="status" className={styles.scope}>Paid bookings: latest 10,000 payment records checked; count may be incomplete.</p>}
  <SearchConsoleInsights token={token} days={days}/>
  <div className={styles.metrics}>{[{label:"Page views",value:data.pageViews,note:"Customer page loads and navigation"},{label:"Equipment searches",value:data.searchCount,note:"Completed text searches"},{label:"Unique visitors",value:data.uniqueVisitors,note:"Distinct anonymous browsers",trend:"visitors"},{label:"Cart additions",value:data.cartAdds,note:"Includes marketing-only equipment",trend:"adds"},{label:"Paid bookings",value:data.purchases,note:"Recorded card or account credit checkouts"},{label:"Active members",value:data.membership.active,note:"Current account entitlements"},{label:"Gaffer conversations",value:data.gaffer,note:"Connected website voice calls"},{label:"No-result searches",value:data.noResults,note:"Recorded unmet equipment searches"}].map(metric=><div key={metric.label}><span>{metric.label}</span><strong>{metric.value.toLocaleString("en-GB")}</strong><small>{metric.note}</small>{metric.trend&&<Trend values={trafficValues(metric.trend as "adds"|"visitors")}/>}</div>)}</div>
  <div className={styles.central}><section className={`${styles.panel} ${styles.equipment}`}><header><h2>Most added to cart</h2><span>Adds <b>Units</b></span></header><div className={styles.equipmentRows}>{(allEquipment?data.top:data.top.slice(0,5)).map(row=><article key={row.listingId??row.title}><SmartImage fit="contain" className={styles.equipmentPhoto} src={row.heroImage} fallbackSources={row.imageSources} alt={row.title}/><div><h3 title={row.title}>{rentalTitle(row.title)}</h3><small data-marketing={row.marketingOnly===true}><i/>{row.marketingOnly===true?"Marketing only":row.marketingOnly===false?"Rental listing":"Listing status unknown"}</small></div><div className={styles.bar}><i style={{width:`${row.adds*100/maxAdds}%`}}/></div><strong>{row.adds}</strong><span>{row.units}</span></article>)}</div>{!data.top.length&&<p className={styles.empty}>No cart additions recorded in this period.</p>}<button className={styles.link} onClick={()=>setAllEquipment(value=>!value)}>{allEquipment?"Show fewer items":"View all recorded equipment"} &nbsp; →</button></section>
   <div className={styles.right}>
    <section className={`${styles.panel} ${styles.chart}`} aria-label="Daily website traffic">
     <header><h2>Visitors &amp; cart activity</h2><div className={styles.legend}><span><i/>Unique visitors</span><span><i/>Cart additions</span></div></header>
     {observedTraffic.length ? <svg viewBox="0 0 560 185" role="img" aria-label="Daily unique browsers and cart additions">
      <title>Daily activity over the last {days} days</title>
      {[0,1,2,3].map(i=><g key={i}><line x1="30" x2="550" y1={20+i*45} y2={20+i*45} stroke="#ffffff12"/><text x="1" y={24+i*45} fill="#b2b0a8" fontSize="10">{Math.round(maxChart*(3-i)/3)}</text></g>)}
      <DailyLine values={trafficValues("visitors")} left={30} bottom={155} width={520} height={135} max={maxChart} color="#8fcea0"/>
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
       <thead><tr><th scope="col">Date (UTC)</th><th scope="col">Visitors</th><th scope="col">Cart additions</th></tr></thead>
       <tbody>{trafficDays.map(day=><tr key={day.date}><th scope="row">{day.date}</th>
        {day.coverage === "complete" ? <><td>{day.visitors}</td><td>{day.adds}</td></> :
          <td colSpan={2}>{day.coverage === "partial" ? "Partial day" : "No daily data"}</td>}
       </tr>)}</tbody>
      </table>
     </details>}
    </section>
   <section className={`${styles.panel} ${styles.memberships}`}><h2>Memberships</h2><div className={styles.memberGrid}><div className={styles.memberNumbers}><div><strong>{data.membership.active}</strong><span>Active<br/>members</span></div><div><strong>{data.membership.new}</strong><span>New in<br/>period</span></div><div><strong>{data.membership.scheduledCancellations}</strong><span>Scheduled<br/>cancellations</span></div></div><div className={styles.tiers}>{data.membership.tiers.map(([tier,count])=><div key={tier}><span>{tier}</span><i><b style={{width:`${count*100/Math.max(1,data.membership.active)}%`}}/></i><strong>{count}</strong></div>)}{!data.membership.tiers.length&&<p className={styles.empty}>No active memberships.</p>}</div></div></section></div>
  </div>
  <div className={styles.bottom}><section className={styles.panel}><h2>Popular searches &amp; tags</h2>{rankings(allSearches?data.searches:data.searches.slice(0,5),"No search terms recorded yet.")}<button className={styles.link} onClick={()=>setAllSearches(value=>!value)}>{allSearches?"Show fewer searches":"View recorded searches"} →</button></section><section className={styles.panel}><h2>Unmet demand</h2><p className={styles.subtitle}>Searches that returned no results</p>{rankings(data.misses.slice(0,5),"No unsuccessful searches recorded.")}<button className={styles.link} onClick={onInventory}>Review inventory &amp; demand →</button></section><section className={styles.panel}><h2>Gaffer &amp; website activity</h2><div className={styles.activity}>{[["Connected Gaffer calls",data.gaffer],["Website checkout starts",data.checkouts],["Interest registrations",data.interest]].map(([label,count])=><div key={label}><strong>{count}</strong><div><span>{label}</span><i><b style={{width:`${Number(count)*100/Math.max(1,data.gaffer,data.checkouts,data.interest)}%`}}/></i></div></div>)}</div><p className={styles.subtitle}>Checkout and interest totals cover the website; they are not attributed to Gaffer.</p></section></div>
  {journey && <section className={styles.panel} aria-label="Unmet demand and checkout journey"><header><h2>Demand &amp; checkout outcomes</h2><span>Real basket actions</span></header><div className={styles.outcomes}>
    <section><h3>Unavailable equipment requested</h3><p>One request per equipment, dates and quantity per browser day.</p>{rankings(journey.unavailable.map(row=>[row.title,row.requests]),"No unavailable requests recorded yet.")}<button className={styles.link} onClick={onInventory}>Review inventory →</button></section>
    <section><h3>Accepted alternatives</h3><p>Recorded after a successful basket switch or separate addition.</p>{rankings(journey.replacements.map(row=>[row.title+' → '+row.replacementTitle,row.count]),"No accepted alternatives recorded yet.")}</section>
    <section><h3>Checkout drop-off</h3>
      {checkoutAttempts && <div className={styles.journeyTotals}><div><strong>{checkoutAttempts.checkoutSessions}</strong><span>Checkout attempts</span></div>{checkoutOutcomeRows(checkoutAttempts).map(([label,count])=><div key={label}><strong>{count}</strong><span>{label}</span></div>)}</div>}
      {checkoutAttempts && rankings(checkoutAttempts.exitStages,"No attempts inactive before handoff.")}
      <p>After 30 minutes, attempts without a payment outcome are grouped by their last recorded step. Use Paid bookings above for completed payments.</p>
      {!!legacyCheckouts?.checkoutSessions && <details className={styles.legacyCheckouts}>
        <summary>Earlier browser-based estimates</summary>
        <p>{legacyCheckouts.checkoutSessions.toLocaleString("en-GB")} checkouts · {checkoutOutcomeRows(legacyCheckouts).map(([label,count])=>`${count.toLocaleString("en-GB")} ${label.toLowerCase()}`).join(" · ")}</p>
      </details>}
    </section>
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
  <section className={styles.panel}><h2>Search terms</h2>{rankings(data.terms,"No text searches recorded.")}</section><section className={styles.panel}><h2>Category tags</h2>{rankings(data.tags,"No category selections recorded.")}</section>
  <section className={`${styles.panel} ${styles.pages}`}><h2>Most visited pages</h2>{rankings(data.pages,"No identifiable page sessions recorded.")}</section>
 </section>;
}
