const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ts = require('typescript');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const traffic = load('shared/analyticsTraffic.ts');
const searchConsole = load('src/lib/searchConsoleInsights.ts');
const { checkoutDemand } = load('shared/checkoutDemand.ts');
const { claimCheckoutAnalyticsAttempt } = load('src/lib/checkoutAnalyticsAttempt.ts');
const { clearCheckoutResume } = load('src/lib/checkoutResume.ts');
process.env.ADMIN_TOKEN = 'fixture-owner';
const analytics = load('convex/analytics.ts');
const now = Date.now();
const types = ['view', 'listing_open', 'search', 'search_tag', 'search_no_results', 'add_to_cart', 'register_interest', 'gaffer_connected', 'checkout_start', 'unavailable_request', 'replacement_selected', 'checkout_opened', 'checkout_form_ready', 'checkout_failure', 'payment_redirect'];
assert.equal(traffic.isSensitiveAnalyticsSearchTerm('renter@example.com'),true,'Email addresses are classified as sensitive search text');
assert.equal(traffic.isSensitiveAnalyticsSearchTerm('+44 7700 900123'),true,'Phone numbers are classified as sensitive search text');
assert.equal(traffic.isSensitiveAnalyticsSearchTerm('Sony FX3 24-70mm f/2.8'),false,'Normal camera and lens queries remain useful demand terms');

function browser({ua='Mozilla/5.0 Chrome/140.0 Safari/537.36', webdriver=false, storage=true}={}) {
  const values = new Map();
  const context = { exports: {}, require: name => name === './analytics' ? { readConsent: () => values.get('dbc_ga_consent') ?? null } : traffic, crypto: require('node:crypto').webcrypto, URLSearchParams,
    navigator: { userAgent: ua, webdriver }, window: { location: { pathname: '/gear', search: '' } },
    localStorage: { getItem(k) { if (!storage) throw Error('disabled'); return values.get(k) ?? null; }, setItem(k,v) { if (!storage) throw Error('disabled'); values.set(k,v); } } };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/session.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText, context);
  const dispatcher = { exports: {}, require: name => name === './session' ? context.exports : name === './analytics' ? {} : traffic };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/lib/firstPartyAnalytics.ts','utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText, dispatcher);
  return {...context, get: context.exports.getSessionId, dispatch: dispatcher.exports.trackFirstPartyEvent, values};
}

(async()=>{
  const insightsCopy=fs.readFileSync('src/components/admin/AdminInsights.tsx','utf8'), searchCopy=fs.readFileSync('src/components/admin/SearchConsoleInsights.tsx','utf8');
  const gearCardCopy=fs.readFileSync('src/components/GearCard.tsx','utf8');
  assert.match(gearCardCopy,/trackFirstPartyEvent\(track,\s*\{\s*type:\s*"listing_open"/,'Opening a gear card records a consent-gated first-party listing click');
  assert.match(insightsCopy,/only browsers that accepted analytics/i,'The admin labels on-site counts as consented traffic');
  assert.match(insightsCopy,/Recorded search events, including older records/,'The search total describes its legacy event coverage');
  assert.match(insightsCopy,/undetected bots may remain/i,'First-party analytics does not promise complete bot exclusion');
  assert.match(insightsCopy,/<summary>About these numbers<\/summary>/,'Detailed traffic caveats stay available in a compact disclosure');
  assert.doesNotMatch(insightsCopy,/label:"No-result searches"/,'No-result counts are not repeated in both the KPI strip and unmet-demand panel');
  assert.match(insightsCopy,/open=\{hasSearchActivity\}/,'Search and page reports expand automatically when they contain data');
  assert.match(insightsCopy,/rankings\(data\.terms/,'Populated search-term rankings remain available');
  assert.match(insightsCopy,/rankings\(data\.tags/,'Populated category rankings remain available');
  assert.match(insightsCopy,/rankings\(data\.pages/,'Populated page-visit rankings remain available');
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

  const held = new Set();
  const locks = { async request(name, options, callback) {
    assert.deepEqual(options, { ifAvailable: true });
    if (held.has(name)) return callback(null);
    held.add(name);
    try { return await callback({ name }); } finally { held.delete(name); }
  } };
  const storage = (source = new Map()) => {
    const data = new Map(source);
    return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
  };
  const firstTab = storage();
  const firstAttempt = claimCheckoutAnalyticsAttempt(firstTab, 'guest', locks, now);
  const firstId = await firstAttempt.id;
  assert.equal(traffic.isCheckoutAttemptId(firstId), true);
  const clonedTab = storage(firstTab.data);
  const clone = claimCheckoutAnalyticsAttempt(clonedTab, 'guest', locks, now + 100);
  const cloneId = await clone.id;
  assert.notEqual(firstId, cloneId, 'A simultaneous cloned tab gets a distinct ID despite copied browser storage');
  firstAttempt.release();
  await Promise.resolve();
  const reloaded = claimCheckoutAnalyticsAttempt(firstTab, 'guest', locks, now + 200);
  assert.equal(await reloaded.id, firstId, 'Reload can continue the prior tab attempt');
  reloaded.release();
  clone.release();
  await Promise.resolve();
  const withoutLocks = claimCheckoutAnalyticsAttempt(clonedTab, 'guest', undefined, now);
  assert.notEqual(await withoutLocks.id, cloneId, 'Unavailable Web Locks never merges a cloned browser ID');
  withoutLocks.release();
  const expired = claimCheckoutAnalyticsAttempt(clonedTab, 'guest', locks, now + 25 * 60 * 60000);
  assert.notEqual(await expired.id, cloneId, 'Old markers expire');
  expired.release();
  clearCheckoutResume(firstTab);
  const next = claimCheckoutAnalyticsAttempt(firstTab, 'guest', locks, now + 1000);
  assert.notEqual(await next.id, firstId, 'Clearing completed checkout also retires the diagnostic marker');
  next.release();

  const attemptEvent = (type, sessionId, minutes) => ({ type, sessionId, at: now - minutes * 60_000 });
  const exact = checkoutDemand([
    attemptEvent('checkout_opened', firstId, 120),
    attemptEvent('checkout_opened', cloneId, 119),
    attemptEvent('checkout_start', firstId, 115),
    attemptEvent('payment_redirect', firstId, 114),
    attemptEvent('checkout_opened', firstId, 70),
    attemptEvent('payment_redirect', firstId, 69),
    attemptEvent('checkout_failure', cloneId, 58),
    attemptEvent('checkout_opened', cloneId, 57),
    attemptEvent('checkout_form_ready', cloneId, 56),
    attemptEvent('checkout_opened', 'checkout-attempt:malformed', 55),
    attemptEvent('checkout_opened', 'legacy', 120),
    attemptEvent('payment_redirect', 'legacy', 119),
  ], now);
  assert.deepEqual(exact.observedAttempts, {
    checkoutSessions: 2, paymentHandoffs: 1, recoveredPayments: 0, recentBeforePayment: 0, inactiveBeforePayment: 1, exitStages: [['Payment could not start', 1]],
    stageReach: [['Checkout opened', 2], ['Details & agreements complete', 1], ['Payment requested', 1]],
  });
  assert.deepEqual(exact.legacySessions, { checkoutSessions: 1, paymentHandoffs: 1, recoveredPayments: 0, recentBeforePayment: 0, inactiveBeforePayment: 0, exitStages: [], stageReach: [['Checkout opened', 1], ['Details & agreements complete', 0], ['Payment requested', 0]] });
  assert.equal(exact.checkoutSessions, 3, 'Existing aggregate consumers retain combined counts');
  assert.deepEqual(exact.paymentFriction, { affected: 1, reachedPayment: 0, recent: 0, inactive: 1 });
  const recentId = 'checkout-attempt:22222222-2222-4222-8222-222222222222';
  const receivedOutOfOrder = checkoutDemand([
    attemptEvent('payment_redirect', firstId, 121),
    attemptEvent('checkout_opened', firstId, 120),
    attemptEvent('checkout_payment_recovered', firstId, 118),
    attemptEvent('checkout_opened', cloneId, 119),
    attemptEvent('checkout_payment_recovered', cloneId, 118),
    attemptEvent('checkout_payment_recovered', cloneId, 117),
    attemptEvent('checkout_opened', recentId, 29),
  ], now);
  assert.deepEqual(receivedOutOfOrder.observedAttempts, {
    checkoutSessions: 3, paymentHandoffs: 1, recoveredPayments: 1, recentBeforePayment: 1, inactiveBeforePayment: 0, exitStages: [],
    stageReach: [['Checkout opened', 3], ['Details & agreements complete', 0], ['Payment requested', 0]],
  }, 'Each observed checkout has one outcome even when recovery replays or follows its handoff');
  const paymentFrictionReport = checkoutDemand([
    attemptEvent('checkout_opened', firstId, 120),
    attemptEvent('checkout_failure', firstId, 119),
    attemptEvent('checkout_failure', firstId, 118),
    attemptEvent('payment_redirect', firstId, 117),
    attemptEvent('checkout_opened', cloneId, 110),
    attemptEvent('checkout_failure', cloneId, 109),
    attemptEvent('checkout_opened', recentId, 31),
    attemptEvent('checkout_failure', recentId, 29),
    attemptEvent('checkout_failure', 'checkout-attempt:33333333-3333-4333-8333-333333333333', 20),
    attemptEvent('checkout_opened', 'legacy', 120),
    attemptEvent('checkout_failure', 'legacy', 119),
  ], now);
  assert.deepEqual(paymentFrictionReport.paymentFriction, { affected: 3, reachedPayment: 1, recent: 1, inactive: 1 },
    'Payment friction keeps recovered failures visible and counts each observed attempt only once');
  assert(!JSON.stringify(paymentFrictionReport.paymentFriction).includes(firstId), 'Only counts reach the dashboard');
  const legacyRecovery = checkoutDemand([
    attemptEvent('checkout_opened', 'legacy-recovered', 60),
    attemptEvent('checkout_payment_recovered', 'legacy-recovered', 50),
    attemptEvent('checkout_payment_recovered', 'legacy-recovered', 49),
    attemptEvent('checkout_opened', 'legacy-recovered', 28),
    attemptEvent('checkout_opened', 'legacy-inactive', 30),
  ], now);
  assert.deepEqual(legacyRecovery.legacySessions, {
    checkoutSessions: 3, paymentHandoffs: 0, recoveredPayments: 1, recentBeforePayment: 1, inactiveBeforePayment: 1, exitStages: [['Checkout opened', 1]],
    stageReach: [['Checkout opened', 3], ['Details & agreements complete', 0], ['Payment requested', 0]],
  }, 'The legacy episode separates a resumed paid checkout, a recent return and the exact inactivity cutoff');

  const legacyReloadAfterFailure = checkoutDemand([
    attemptEvent('checkout_opened', 'legacy-reload', 90),
    attemptEvent('checkout_form_ready', 'legacy-reload', 79),
    attemptEvent('checkout_start', 'legacy-reload', 78),
    attemptEvent('checkout_failure', 'legacy-reload', 77),
    attemptEvent('checkout_opened', 'legacy-reload', 76),
    attemptEvent('checkout_form_ready', 'legacy-reload', 75),
  ], now);
  assert.deepEqual(legacyReloadAfterFailure.legacySessions.exitStages, [['Payment could not start', 1]],
    'Reloading the same legacy checkout retains its observed payment failure');

  const human = browser();
  assert.equal(human.get(), '', 'The browser has no usable analytics ID before a choice');
  assert.equal(human.values.has('dbc_sid'), false, 'An undecided browser must not store an analytics ID');
  human.values.set('dbc_ga_consent', 'granted');
  assert.match(human.get(), /^[a-f0-9-]{36}$/); assert.equal(human.get(),human.get());
  human.values.set('dbc_ga_consent', 'denied');
  assert.equal(human.get(), '', 'Revocation also blocks an already-cached browser ID');
  human.values.set('dbc_ga_consent', 'granted');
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

  const dispatchBrowser=browser(), requests=[];
  const request = async ({type,sessionId}) => { requests.push({type,sessionId}); };
  const dispatch = async (target) => {
    for (const type of types) await target.dispatch(request,{type,path:'/gear',...(type==='checkout_opened'?{sessionId:firstId}:{})});
  };
  await dispatch(dispatchBrowser);
  assert.deepEqual(requests,[],'Every first-party browser event type returns before making an analytics network call on undecided consent');
  dispatchBrowser.values.set('dbc_ga_consent','granted');
  await dispatch(dispatchBrowser);
  assert.deepEqual(requests.map(event=>event.type),types,'Consented events send through the common gate');
  assert.equal(requests.find(event=>event.type==='checkout_opened').sessionId,firstId,'Consent preserves the explicit per-attempt analytics identity');
  dispatchBrowser.values.set('dbc_ga_consent','denied');
  await dispatch(dispatchBrowser);
  for(const excluded of [browser({webdriver:true}),admin,visit,optout]){
    excluded.values.set('dbc_ga_consent','granted');
    await dispatch(excluded);
  }
  assert.equal(requests.length,types.length,'Withdrawal and excluded traffic suppress the request itself');
  dispatchBrowser.values.set('dbc_ga_consent','granted');
  await dispatchBrowser.dispatch(request,{type:'view',path:'/admin/customers'});
  assert.equal(requests.length,types.length);
  const searchRequests=[];
  for(const path of ['renter@example.com','+44 7700 900123']) {
    const sent=await dispatchBrowser.dispatch(async event=>{searchRequests.push(event);},{type:'search',path});
    assert.equal(sent,false,'Sensitive contact details never enter the first-party search analytics request');
  }
  const safeSearchSent=await dispatchBrowser.dispatch(async event=>{searchRequests.push(event);},{type:'search',path:'Sony FX3 24-70mm'});
  assert.equal(safeSearchSent,true);
  assert.deepEqual(searchRequests.map(event=>event.path),['Sony FX3 24-70mm']);

  const tracedListing = put('listings', {title:'Tracked lens', active:true});
  for (const type of types) await analytics.track.handler({db},{type,path:type==='view'?'/gear':'test lens',sessionId:human.get(),qty:2,
    ...(['listing_open','add_to_cart'].includes(type)?{listingId:tracedListing._id}:{})});
  const beforeSensitiveSearch=tables.get('events').length;
  await analytics.track.handler({db},{type:'search',path:'renter@example.com',sessionId:human.get()});
  await analytics.track.handler({db},{type:'search_no_results',path:'+44 7700 900123',sessionId:human.get()});
  assert.equal(tables.get('events').length,beforeSensitiveSearch,'The server rejects sensitive search terms even when callers bypass the browser wrapper');
  await analytics.track.handler({db},{type:'checkout_opened',sessionId:firstId});
  await analytics.track.handler({db},{type:'payment_redirect',sessionId:firstId});
  await analytics.track.handler({db},{type:'checkout_opened',sessionId:cloneId});
  await analytics.track.handler({db},{type:'checkout_payment_recovered',sessionId:cloneId});
  await analytics.track.handler({db},{type:'checkout_opened',sessionId:recentId});
  const beforeInvalid = tables.get('events').length;
  await analytics.track.handler({db},{type:'view',sessionId:firstId});
  await analytics.track.handler({db},{type:'checkout_opened',sessionId:'checkout-attempt:invalid'});
  await analytics.track.handler({db},{type:'checkout_opened',sessionId:firstId,title:'Unexpected context'});
  assert.equal(tables.get('events').length,beforeInvalid,'Attempt rows accept only well-formed checkout stages with no extra context');
  // Public event payloads are never evidence of a paid booking.
  await analytics.track.handler({db},{type:'purchase'});
  put('bookings',{status:'pending_verification',currency:'GBP',total:25,checkoutPaidAt:now,checkoutExpectedAmountPence:2500,checkoutPaymentAmountPence:2500,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'paid',stripePaymentIntentId:'pi_fixture',lineItems:[]});
  put('bookings',{status:'pending_verification',currency:'GBP',total:30,checkoutPaidAt:now,checkoutExpectedAmountPence:3000,checkoutPaymentAmountPence:3000,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'paid',lineItems:[]});
  const args={token:'fixture-owner',now:now+60000,days:30};
  const ctx={db:{...db,normalizeId:()=>null}};
  assert.deepEqual(await analytics.insights.handler(ctx,{...args,token:'not-an-admin'}),{authorized:false},'First-party funnel totals remain unavailable without the admin token');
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
  assert.equal(before.insights.pageViews,1); assert.equal(before.insights.listingOpens,1); assert.equal(before.insights.topOpened[0].opens,1); assert.equal(before.insights.searchCount,1);
  assert.equal(before.insights.topOpened[0].adds,1,'Opened listings include actual adds from the same listing ID');
  assert.equal(before.insights.top[0].opens,1,'Added listings include actual opens from the same listing ID despite different event types');
  assert.equal(before.insights.gaffer,1); assert.equal(before.insights.purchases,1);
  assert.deepEqual(before.insights.searchOutcomes, { completed:0, noResults:0 }, 'Older two-event data is excluded from the outcome rate');
  for (const [type,path] of [['search_with_results','FX3'],['search_without_results','Unlisted mount'],['search_without_results','someone@example.com']]) {
    await analytics.track.handler({db},{type,path,sessionId:human.get()});
  }
  const searchReport = await snapshot();
  assert.deepEqual(searchReport.insights.searchOutcomes, { completed:2, noResults:1 });
  assert.equal(searchReport.insights.searchCount,3,'Each new search counts once alongside legacy search events');
  assert.equal(searchReport.insights.noResults,2,'Historical misses stay visible in the raw count');
  assert.deepEqual(searchReport.insights.misses, [['test lens',1],['unlisted mount',1]]);
  await analytics.track.handler({db},{type:'search_filtered_without_results',path:'Sony FX3',sessionId:human.get()});
  await analytics.track.handler({db},{type:'search_filtered_without_results',path:'private@example.com',sessionId:human.get()});
  const filteredReport = await snapshot();
  assert.deepEqual(filteredReport.insights.searchOutcomes, { completed:3, noResults:2 }, 'Filtered empty views count towards search outcome rates');
  assert.equal(filteredReport.insights.filteredNoResults,1,'Filtered empty views are separately counted and private terms are rejected');
  assert.deepEqual(filteredReport.insights.filteredSearches,[['sony fx3',1]],'Filter-only search terms remain separate and exclude private terms');
  assert.deepEqual(filteredReport.insights.misses,searchReport.insights.misses,'Filter-only misses do not imply missing inventory');
  assert.deepEqual(before.insights.journey.observedAttempts, {
    checkoutSessions: 3, paymentHandoffs: 1, recoveredPayments: 1, recentBeforePayment: 1, inactiveBeforePayment: 0, exitStages: [],
    stageReach: [['Checkout opened', 3], ['Details & agreements complete', 0], ['Payment requested', 0]],
  }, 'The production Insights handler reports the observed attempt outcomes independently of paid receipt counts');
  await analytics.track.handler({db},{type:'purchase',sessionId:human.get()});
  const replay = await snapshot();
  assert.equal(replay.summary.purchases24,1,'Public purchase events cannot inflate paid bookings');
  assert.equal(replay.insights.purchases,1,'Unproven booking receipt and duplicate purchase events are excluded');
  put('bookings',{status:'returned',currency:'GBP',total:0,subtotal:35,creditApplied:35,checkoutCreditState:'spent',checkoutPaidAt:now,checkoutExpectedAmountPence:0,checkoutPaymentAmountPence:0,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'no_payment_required',lineItems:[]});
  put('bookings',{status:'pending_verification',currency:'GBP',total:25,checkoutPaidAt:now+120000,checkoutExpectedAmountPence:2500,checkoutPaymentAmountPence:2500,checkoutPaymentCurrency:'gbp',checkoutPaymentStatus:'paid',stripePaymentIntentId:'pi_future',lineItems:[]});
  const withCredit = await snapshot();
  assert.equal(withCredit.summary.purchases24,2,'A fully spent-credit receipt counts once; future receipts do not');
  assert.equal(withCredit.insights.purchases,2);
  const cardReceipt = { status:'returned', currency:'GBP', total:25, checkoutPaidAt:now,
    checkoutExpectedAmountPence:2500, checkoutPaymentAmountPence:2500, checkoutPaymentCurrency:'gbp',
    checkoutPaymentStatus:'paid', lineItems:[] };
  const creditReceipt = { status:'returned', currency:'GBP', total:0, subtotal:35, creditApplied:35,
    checkoutCreditState:'spent', checkoutPaidAt:now, checkoutExpectedAmountPence:0, checkoutPaymentAmountPence:0,
    checkoutPaymentCurrency:'gbp', checkoutPaymentStatus:'no_payment_required', stripeCheckoutSessionId:'cs_credit_once', lineItems:[] };
  put('bookings',{...cardReceipt,stripePaymentIntentId:'pi_fixture',stripeCheckoutSessionId:'cs_card_reconciled'});
  put('bookings',{...cardReceipt,stripePaymentIntentId:'pi_distinct',stripeCheckoutSessionId:'cs_card_distinct'});
  put('bookings',creditReceipt);
  put('bookings',creditReceipt);
  const deduplicated = await snapshot();
  assert.equal(deduplicated.summary.purchases24,4,'Copied rows sharing a payment intent or a fully credited checkout session do not add another receipt');
  assert.equal(deduplicated.insights.purchases,4,'Dashboard and Insights count the same distinct checkout evidence');
  const journeyListing = put('listings', {title:'Journey lens', active:true});
  const otherListing = put('listings', {title:'Unrelated lens', active:true});
  const activity = (type, sessionId, minute, listingId = journeyListing._id) =>
    put('events', {type, listingId, at:now+minute, sessionId, path:'/gear'});
  activity('add_to_cart', 'fixture-converted-browser', 150);
  activity('listing_open', 'fixture-converted-browser', 100);
  activity('listing_open', 'fixture-converted-browser', 101);
  activity('add_to_cart', 'fixture-converted-browser', 151);
  activity('add_to_cart', 'fixture-add-first-browser', 90);
  activity('listing_open', 'fixture-add-first-browser', 100);
  activity('listing_open', 'fixture-other-item-browser', 100);
  activity('add_to_cart', 'fixture-other-item-browser', 150, otherListing._id);
  activity('listing_open', 'fixture-equal-time-browser', 100);
  activity('add_to_cart', 'fixture-equal-time-browser', 100);
  activity('add_to_cart', 'fixture-add-only-browser', 150);
  activity('listing_open', undefined, 100);
  activity('listing_open', 'excluded:bot', 100);
  activity('add_to_cart', 'excluded:bot', 150);
  const sequenceReport = await analytics.insights.handler(ctx,args);
  assert.deepEqual(sequenceReport.topOpened.find(row=>row.listingId===journeyListing._id)?.browserActivity,{opened:4,addedAfterOpen:1},
    'Only distinct browsers adding the same gear strictly after an identifiable open contribute to the numerator');
  assert(!JSON.stringify(sequenceReport).includes('fixture-converted-browser'),'No individual browser identifier leaves analytics');
  console.log('PASS analytics traffic: real browsers, storage failures, bots, WebDriver, persistent admin/QA opt-out, ingestion and every aggregate; payment receipts preserved.');
})().catch(e=>{console.error(e);process.exitCode=1});
