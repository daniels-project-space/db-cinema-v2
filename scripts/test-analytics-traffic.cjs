const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ts = require('typescript');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const traffic = load('shared/analyticsTraffic.ts');
const searchConsole = load('src/lib/searchConsoleInsights.ts');
process.env.ADMIN_TOKEN = 'fixture-owner';
const analytics = load('convex/analytics.ts');
const now = Date.now();
const types = ['view', 'search', 'search_tag', 'search_no_results', 'add_to_cart', 'register_interest', 'gaffer_connected', 'checkout_start', 'unavailable_request', 'replacement_selected', 'checkout_opened', 'checkout_form_ready', 'checkout_failure', 'payment_redirect'];

function browser({ua='Mozilla/5.0 Chrome/140.0 Safari/537.36', webdriver=false, storage=true}={}) {
  const values = new Map();
  const context = { exports: {}, require: () => traffic, crypto: require('node:crypto').webcrypto, URLSearchParams,
    navigator: { userAgent: ua, webdriver }, window: { location: { pathname: '/gear', search: '' } },
    localStorage: { getItem(k) { if (!storage) throw Error('disabled'); return values.get(k) ?? null; }, setItem(k,v) { if (!storage) throw Error('disabled'); values.set(k,v); } } };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/session.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText, context);
  return {...context, get: context.exports.getSessionId, values};
}

(async()=>{
  const insightsCopy=fs.readFileSync('src/components/admin/AdminInsights.tsx','utf8'), searchCopy=fs.readFileSync('src/components/admin/SearchConsoleInsights.tsx','utf8');
  assert.match(insightsCopy,/undetected bots may remain/i,'First-party analytics does not promise complete bot exclusion');
  assert.match(searchCopy,/may still count undetected bots/i,'Search Console clearly distinguishes crawler counts from heuristic filtering');
  const gscRange=searchConsole.buildSearchConsoleDateRange(7,Date.UTC(2026,10,2,20));
  assert.equal(gscRange.startDate,'2026-10-24'); assert.equal(gscRange.endDate,'2026-10-30'); assert.equal(gscRange.days,7,'Search Console range uses finalized Pacific dates and a three-day processing buffer');
  const searchSummary=searchConsole.summarizeSearchConsoleRows([
    {clicks:2,impressions:20,ctr:.1,position:2},
    {clicks:3,impressions:10,ctr:.3,position:4},
  ]);
  assert.equal(searchSummary.clicks,5); assert.equal(searchSummary.impressions,30); assert.equal(searchSummary.ctr,5/30); assert.equal(searchSummary.position,8/3,'Search Console totals weight average position by impressions');
  const emptySearchSummary=searchConsole.summarizeSearchConsoleRows([]);
  assert.equal(emptySearchSummary.clicks,0); assert.equal(emptySearchSummary.impressions,0); assert.equal(emptySearchSummary.ctr,0); assert.equal(emptySearchSummary.position,0);
  const human = browser(); assert.match(human.get(), /^[a-f0-9-]{36}$/); assert.equal(human.get(),human.get());
  const disabled = browser({storage:false}); assert.equal(disabled.get(),disabled.get());
  for (const ua of ['Googlebot/2.1','bingbot/2.0','HeadlessChrome/140.0','facebookexternalhit/1.1','curl/8.0','Python-requests/2.0','Lighthouse','UptimeRobot']) {
    assert.equal(browser({ua}).get(),'excluded:bot',ua);
  }
  assert.equal(browser({webdriver:true}).get(),'excluded:bot');
  const admin=browser(); admin.values.set('dbc_admin','fixture'); assert.equal(admin.get(),'excluded:internal');
  admin.values.delete('dbc_admin'); assert.equal(admin.get(),'excluded:internal','Admin browser stays excluded after logout');
  assert.equal(browser({ua:'Mozilla/5.0 Firefox/144.0'}).get().startsWith('excluded:'),false);
  const optout=browser(); optout.window.location.search='?analytics=off'; assert.equal(optout.get(),'excluded:internal');
  optout.window.location.search=''; assert.equal(optout.values.get('dbc_analytics_exclude'),'1'); assert.equal(optout.get(),'excluded:internal');
  const visit=browser({storage:false}); visit.window.location.pathname='/admin'; assert.equal(visit.get(),'excluded:internal');
  visit.window.location.pathname='/gear'; assert.equal(visit.get(),'excluded:internal');

  for (const type of types) await analytics.track.handler({db},{type,path:type==='view'?'/gear':'test lens',sessionId:human.get(),qty:2});
  // Public event payloads are never evidence of a paid booking.
  await analytics.track.handler({db},{type:'purchase'});
  put('bookings',{status:'pending_verification',currency:'GBP',total:25,checkoutPaidAt:now,checkoutExpectedAmountPence:2500,checkoutPaymentAmountPence:2500,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'paid',stripePaymentIntentId:'pi_fixture',lineItems:[]});
  put('bookings',{status:'pending_verification',currency:'GBP',total:30,checkoutPaidAt:now,checkoutExpectedAmountPence:3000,checkoutPaymentAmountPence:3000,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'paid',lineItems:[]});
  const args={token:'fixture-owner',now:now+60000,days:30};
  const ctx={db:{...db,normalizeId:()=>null}};
  const snapshot=async()=>({summary:await analytics.adminSummary.handler(ctx,args),insights:await analytics.insights.handler(ctx,args),demand:await analytics.cartDemand.handler(ctx,args)});
  const before=await snapshot(); const count=tables.get('events').length;
  for(const sessionId of ['excluded:bot','excluded:internal']) for(const type of types)
    await analytics.track.handler({db},{type,path:'/gear',sessionId,qty:99});
  for(const type of types) await analytics.track.handler({db},{type,path:'/admin/customers',sessionId:'legacy-admin'});
  assert.equal(tables.get('events').length,count,'Excluded events never enter storage');
  assert.deepEqual(await snapshot(),before,'All aggregates retain customer activity only');
  // Filters also protect reports containing previously imported excluded rows.
  for(const type of types) {
    put('events',{type,path:'/gear',sessionId:'excluded:internal',at:now,qty:99});
    put('events',{type,path:'/gear',sessionId:'excluded:bot',at:now,qty:99});
    put('events',{type,path:'/admin',sessionId:'legacy-admin',at:now,qty:99});
  }
  assert.deepEqual(await snapshot(),before,'Summary, insights, rankings, live viewers, funnel and cart demand consistently exclude marked history');
  for(const type of types) put('events',{type,path:'/future',sessionId:'future-human',at:args.now+60000,qty:99});
  for(let index=0;index<20001;index++) put('events',{type:'view',path:'/future',sessionId:`future-${index}`,at:args.now+60000});
  assert.deepEqual(await snapshot(),before,'Future events cannot enter any report or displace current events in the bounded insights sample');
  assert.equal(before.insights.pageViews,1); assert.equal(before.insights.searchCount,1);
  assert.equal(before.insights.gaffer,1); assert.equal(before.insights.purchases,1);
  await analytics.track.handler({db},{type:'purchase',sessionId:human.get()});
  const replay = await snapshot();
  assert.equal(replay.summary.purchases24,1,'Public purchase events cannot inflate paid bookings');
  assert.equal(replay.insights.purchases,1,'Unproven booking receipt and duplicate purchase events are excluded');
  put('bookings',{status:'returned',currency:'GBP',total:0,subtotal:35,creditApplied:35,checkoutCreditState:'spent',checkoutPaidAt:now,checkoutExpectedAmountPence:0,checkoutPaymentAmountPence:0,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'no_payment_required',lineItems:[]});
  put('bookings',{status:'pending_verification',currency:'GBP',total:25,checkoutPaidAt:now+120000,checkoutExpectedAmountPence:2500,checkoutPaymentAmountPence:2500,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'paid',stripePaymentIntentId:'pi_future',lineItems:[]});
  const withCredit = await snapshot();
  assert.equal(withCredit.summary.purchases24,2,'A fully spent-credit receipt counts once; future receipts do not');
  assert.equal(withCredit.insights.purchases,2);
  console.log('PASS analytics traffic: real browsers, storage failures, bots, WebDriver, persistent admin/QA opt-out, ingestion and every aggregate; payment receipts preserved.');
})().catch(e=>{console.error(e);process.exitCode=1});
