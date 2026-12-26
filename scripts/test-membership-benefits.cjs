const assert = require('node:assert/strict');
const { load, db, put, tables } = require('./lib/rentalTestHarness.cjs');
const shared = load('shared/membership.ts');
const rentalBenefits = load('shared/rentalBenefits.ts');
const billing = load('convex/lib/membershipBilling.ts');
const m = load('convex/membershipBenefits.ts');
const bookings = load('convex/bookings.ts');
const { membershipRentalBenefitAccount } = load('convex/lib/rentalBenefitAccount.ts');
const { loyaltyProgress } = load('convex/lib/loyalty.ts');
const ctx = { db };
const version = shared.MEMBERSHIP_TERMS_VERSION;
(async () => {
  assert.deepEqual(shared.TIERS.map(t => [t.name,t.monthlyGbp,t.monthlyCredit]), [['Starter',19,20.9],['Pro',49,58.8],['Studio',99,128.7]]);
  assert.equal(shared.MEMBERSHIP_TERMS_VERSION, '2026-12-membership-v12');
  assert.equal(shared.PREVIOUS_MEMBERSHIP_TERMS_VERSION, '2026-11-membership-v11');
  const termsPage = require('node:fs').readFileSync('src/app/legal/membership/page.tsx','utf8');
  const { membershipBenefitDisclosure } = load('shared/membershipTermsDisclosure.ts');
  const originalSections = [
    ['Monthly credit','Weekend and delivery benefits begin after the first booking is confirmed.'],
    ['Weekend deals','Pro and Studio offer weekend rates.'],
    ['Delivery','Starter reduces delivery quotes.'],
  ];
  const currentSections = membershipBenefitDisclosure(originalSections, shared.MEMBERSHIP_TERMS_VERSION);
  assert.match(currentSections[0][1], /active paid subscription and a clean completed rental/);
  assert.match(currentSections[0][1], /first-month credit may still apply/);
  assert.match(currentSections[1][1], /active paid Pro or Studio subscription and a clean completed rental/);
  assert.match(currentSections[2][1], /clean completed rental/);
  assert.match(currentSections[2][1], /successful paid billing period/);
  assert.deepEqual(membershipBenefitDisclosure(originalSections, shared.PREVIOUS_MEMBERSHIP_TERMS_VERSION), originalSections,
    'accepted historical terms do not acquire the new disclosure');
  assert.equal(originalSections[0][1], 'Weekend and delivery benefits begin after the first booking is confirmed.',
    'disclosure never mutates the historical source');
  assert(termsPage.includes('Weekend and delivery benefits begin after the first booking is confirmed.'));
  assert(termsPage.includes('const VERSIONS = [MEMBERSHIP_TERMS_VERSION, PREVIOUS_MEMBERSHIP_TERMS_VERSION];'), 'previous accepted version remains accessible on the static page');
  assert(shared.TIERS.every(t => !t.perks.some(perk => perk.includes('deposit waived'))), 'membership plans must not promise a waiver without checking this rental');
  assert(!shared.BENEFITS.some(benefit => /deposit waived|card hold/i.test(benefit.label)), 'the membership comparison must not repeat rental-security terms as plan benefits');
  assert(!require('node:fs').readFileSync('src/components/MembershipHero.tsx','utf8').includes('A separate card hold still protects the gear.'));
  assert.equal(shared.monthlyCreditPence(1900),2470);
  assert.equal(shared.weekendDays(Date.UTC(2026,9,2),Date.UTC(2026,9,4)),3);
  assert.equal(shared.weekendDays(Date.UTC(2026,9,3),Date.UTC(2026,9,4)),2);
  assert.equal(shared.weekendDays(Date.UTC(2026,9,1),Date.UTC(2026,9,2)),0);
  assert.equal(shared.weekendDays(Date.UTC(2026,9,2)+3600000,Date.UTC(2026,9,4)),0);
  assert.equal(shared.exactKitKey([{listingId:'b',qty:1},{listingId:'a',qty:1},{listingId:'a',qty:1}]),shared.exactKitKey([{listingId:'a',qty:2},{listingId:'b',qty:1}]));
  assert.notEqual(shared.exactKitKey([{listingId:'a',qty:1}]),shared.exactKitKey([{listingId:'a',qty:2}]));
  const account = put('accounts',{email:'member@example.invalid',createdAt:Date.now()});
  const checkout = await m.reserveCheckout.handler(ctx,{accountId:account._id,tier:'pro',intro:'trial',requestId:'first',termsVersion:version});
  await assert.rejects(m.reserveCheckout.handler(ctx,{accountId:account._id,tier:'pro',intro:'trial',requestId:'second',termsVersion:version}),/already.*open/);
  assert.equal((await m.reserveCheckout.handler(ctx,{accountId:account._id,tier:'pro',intro:'trial',requestId:'first',termsVersion:version}))._id,checkout._id);
  await m.bindCheckout.handler(ctx,{id:checkout._id,sessionId:'cs_first'});
  await assert.rejects(m.bindCheckout.handler(ctx,{id:checkout._id,sessionId:'cs_wrong'}),/already bound/);
  await m.syncSubscription.handler(ctx,{accountId:account._id,subscriptionId:'sub_first',tier:'pro',status:'trialing',subscriptionCreatedAt:Date.now(),trialEnd:Date.now()+604800000,cancelAtPeriodEnd:false,checkoutId:checkout._id});
  assert.equal(account.membershipIntroUsed,true);
  assert.equal(shared.paidDepositExempt(account),false);
  assert.equal(shared.membershipActiveNow(account),true,'a valid Stripe trial remains active as billing status before the first rental');
  assert.equal(shared.membershipRentalBenefitsActiveNow(account),false,'a standalone free trial grants no recurring rental benefits before a clean completed rental');
  const firstTrialBenefits=rentalBenefits.memberRentalBenefitCandidates({account:{...account,membershipActive:true,membershipTier:'pro',membershipStatus:'trialing',membershipTrialEnd:Date.now()+604800000,stripeSubscriptionId:'sub-first-trial'},subtotalPence:10000,weekendSavingPence:500});
  assert.equal(firstTrialBenefits.find(candidate=>candidate.kind==='weekend').savingPence,0,'An unexpired trial without a clean completed rental grants no membership saving');
  assert.equal(rentalBenefits.memberRentalBenefitCandidates({account:{loyaltyEligible:true},subtotalPence:10000,weekendSavingPence:0}).find(candidate=>candidate.kind==='loyalty').savingPence,0,'A stale eligible flag without an authoritative earned percentage cannot grant the default 10% discount');
  assert.equal(rentalBenefits.memberRentalBenefitCandidates({account:{loyaltyEligible:false,loyaltyPercent:10},subtotalPence:10000,weekendSavingPence:0}).find(candidate=>candidate.kind==='loyalty').savingPence,0,'A stale cached percentage cannot grant Encore when eligibility is false');
  const returningMember=put('accounts',{email:'returning-trial@example.invalid',createdAt:Date.now()});
  const completedAt=Date.now()-86400000;
  put('bookings',{accountId:returningMember._id,guestEmail:returningMember.email,status:'returned',paidConfirmedAt:completedAt-86400000,pickedUpAt:completedAt-86400000,returnedAt:completedAt,actualReturnedAt:completedAt,lineItems:[{title:'Clean rental',start:completedAt-86400000,end:completedAt,qty:1,lineTotal:50}],returnDecision:{actualReturnedAt:completedAt,damageKept:0,depositKept:0,chargeLate:false,inspection:[{key:'camera',title:'Camera',condition:'good',details:'',openCase:false}]}});
  const returningCheckout=await m.reserveCheckout.handler(ctx,{accountId:returningMember._id,tier:'pro',intro:'trial',requestId:'returning-trial',termsVersion:version});
  await m.bindCheckout.handler(ctx,{id:returningCheckout._id,sessionId:'cs_returning_trial'});
  await m.syncSubscription.handler(ctx,{accountId:returningMember._id,subscriptionId:'sub_returning_trial',tier:'pro',status:'trialing',subscriptionCreatedAt:Date.now(),trialEnd:Date.now()+604800000,cancelAtPeriodEnd:false,checkoutId:returningCheckout._id});
  assert.equal(returningMember.firstRentalPaidAt,completedAt-86400000,'subscription sync preserves the historical first-paid-rental marker');
  assert.equal(shared.membershipActiveNow(returningMember),true,'the free trial is active independently of rental benefits');
  const returningBenefitAccount=await membershipRentalBenefitAccount(ctx,returningMember);
  assert.equal(returningBenefitAccount.membershipFirstCleanRentalCompletedAt,completedAt,'only clean returned history is recovered as a membership benefit marker');
  assert.equal(shared.membershipRentalBenefitsActiveNow(returningBenefitAccount),false,'a returning account in a free trial still waits for its first successful paid subscription invoice');
  const projectedTrial={membershipActive:true,membershipTier:'pro',membershipStatus:'trialing',membershipTrialEnd:Date.now()+604800000,membershipHasBillingSubscription:true,membershipFirstCleanRentalCompletedAt:completedAt};
  assert.equal(shared.membershipRentalBenefitsActiveNow(projectedTrial),false,'the signed-in projection retains the paid-invoice gate without exposing the Stripe subscription ID');
  assert.equal(rentalBenefits.memberRentalBenefitCandidates({account:projectedTrial,subtotalPence:10000,weekendSavingPence:500}).find(candidate=>candidate.kind==='weekend').savingPence,0,'Gaffer cannot quote a weekend saving during a free trial');
  assert.equal(shared.membershipRentalBenefitsActiveNow({...projectedTrial,membershipStatus:'active',membershipPaidThrough:Date.now()+86400000}),true,'a paid signed-in projection receives the same rental benefit as the source account');
  assert.equal(shared.membershipRentalBenefitsActiveNow({...projectedTrial,membershipAdminGranted:true}),true,'an explicit admin membership grant remains usable');
  assert.equal(shared.membershipRentalBenefitsActiveNow({...projectedTrial,membershipIsCollectiveComp:true}),true,'a collective complimentary membership remains usable');
  returningBenefitAccount.membershipPaidThrough=Date.now()+30*86400000;
  assert.equal(shared.membershipRentalBenefitsActiveNow(returningBenefitAccount),true,'a returning account gets perks after both the historical clean rental and first successful subscription payment');
  for (const status of ['confirmed','active','returned']) {
    const legacyAccount=put('accounts',{email:`legacy-${status}@example.invalid`,createdAt:Date.now()});
    const legacyBooking=put('bookings',{accountId:legacyAccount._id,guestEmail:legacyAccount.email,status,
      ...(status==='returned'?{pickedUpAt:completedAt-86400000,returnedAt:completedAt,actualReturnedAt:completedAt,returnDecision:{actualReturnedAt:completedAt,inspection:[{key:'camera',title:'Camera',condition:'good',details:'',openCase:false}]}}:{})});
    const recovered=await membershipRentalBenefitAccount(ctx,legacyAccount);
    assert.equal(!!recovered.membershipFirstCleanRentalCompletedAt,status==='returned',`${status} history ${status==='returned'?'with a clean return':'without a completed clean return'} determines benefit eligibility`);
    if(status==='returned')assert.equal(recovered.membershipFirstCleanRentalCompletedAt,completedAt,'legacy clean return time is recovered accurately');
  }
  put('normalized_account_email_migrations',{key:'accounts-v1',cursor:null,complete:true,updatedAt:Date.now()});
  const emailMatchAccount=put('accounts',{email:'legacy-email@example.invalid',normalizedEmail:'legacy-email@example.invalid',createdAt:Date.now()});
  const otherEmailAccount=put('accounts',{email:'unrelated-email@example.invalid',createdAt:Date.now()});
  const unlinkedLegacyBooking=put('bookings',{accountId:undefined,guestEmail:emailMatchAccount.email,status:'returned',pickedUpAt:completedAt-86400000,returnedAt:completedAt,actualReturnedAt:completedAt,returnDecision:{actualReturnedAt:completedAt,inspection:[{key:'camera',title:'Camera',condition:'good',details:'',openCase:false}]}});
  assert.equal((await membershipRentalBenefitAccount(ctx,emailMatchAccount)).membershipFirstCleanRentalCompletedAt,undefined,'an unverified matching email cannot use legacy rental history');
  emailMatchAccount.emailVerifiedAt=Date.now();
  assert.equal((await membershipRentalBenefitAccount(ctx,emailMatchAccount)).membershipFirstCleanRentalCompletedAt,completedAt,'an unlinked normalized-email clean return is recovered for its matching account');
  assert.equal((await membershipRentalBenefitAccount(ctx,otherEmailAccount)).membershipFirstCleanRentalCompletedAt,undefined,'an unlinked legacy rental is not attributed to a different email account');
  const emailCollisionAccount=put('accounts',{email:'same-email@example.invalid',createdAt:Date.now()});
  const idLinkedAccount=put('accounts',{email:'id-owner@example.invalid',createdAt:Date.now()});
  const idLinkedBooking=put('bookings',{accountId:idLinkedAccount._id,guestEmail:emailCollisionAccount.email,status:'returned',pickedUpAt:completedAt-86400000,returnedAt:completedAt,actualReturnedAt:completedAt,returnDecision:{actualReturnedAt:completedAt,inspection:[{key:'camera',title:'Camera',condition:'good',details:'',openCase:false}]}});
  assert.equal((await membershipRentalBenefitAccount(ctx,emailCollisionAccount)).membershipFirstCleanRentalCompletedAt,undefined,'an explicit foreign accountId prevents fallback attribution through a matching guestEmail');
  assert.equal((await membershipRentalBenefitAccount(ctx,idLinkedAccount)).membershipFirstCleanRentalCompletedAt,completedAt,'the explicit accountId remains the authoritative rental owner despite a stale guestEmail');
  const activePaidEncore={membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:Date.now()+86400000,stripeSubscriptionId:'sub-paid',firstRentalPaidAt:completedAt,membershipFirstCleanRentalCompletedAt:completedAt,loyaltyEligible:true,loyaltyPercent:4};
  const paidBenefits=rentalBenefits.memberRentalBenefitCandidates({account:activePaidEncore,subtotalPence:10000,weekendSavingPence:300});
  const paidBest=rentalBenefits.bestBenefit(paidBenefits);
  assert.equal(paidBenefits.find(candidate=>candidate.kind==='loyalty').savingPence,400,'Earned Encore competes while paid membership is active');
  assert.equal(paidBest.kind,'loyalty');assert.equal(paidBest.savingPence,400,'Only the larger active-member or Encore saving is selected');
  const assignedBenefits=rentalBenefits.memberRentalBenefitCandidates({account:{adminEncoreLevel:2,loyaltyEligible:true,loyaltyLevel:2,loyaltyPercent:4,loyaltyCompleted:0},subtotalPence:10000,weekendSavingPence:0});
  assert.equal(assignedBenefits.find(candidate=>candidate.kind==='loyalty').savingPence,400,'an authenticated admin-assigned tier grants its selected benefit immediately without fabricating earned progress');
  for (const [level,percent] of [[1,2],[2,4],[3,10]]) {
    const assigned=put('accounts',{email:`encore-assigned-${level}@example.invalid`,adminEncoreLevel:level});
    const assignedProgress=await loyaltyProgress(ctx,assigned);
    const assignedBenefitAccount=await load('convex/lib/rentalBenefitAccount.ts').rentalBenefitAccount(ctx,assigned);
    const candidates=rentalBenefits.memberRentalBenefitCandidates({account:assignedBenefitAccount,subtotalPence:10000,weekendSavingPence:0});
    assert.equal(assignedProgress.eligible,true,`manual Encore ${level} remains eligible without earned rentals`);
    assert.equal(assignedProgress.completed,0,`manual Encore ${level} does not invent completed rentals`);
    assert.equal(assignedProgress.percent,percent,`manual Encore ${level} resolves its configured percentage`);
    assert.equal(candidates.find(candidate=>candidate.kind==='loyalty').savingPence,percent*100,`manual Encore ${level} reaches the shared checkout/extension/addition calculator immediately`);
  }
  const overrideProgress=await loyaltyProgress(ctx,{_id:'encore-override-matrix',email:'encore-override@example.invalid',adminEncoreLevel:3,loyaltyHistoricalLevel:1,loyaltyPolicyVersion:'reviewed-clean-completed-rental-earned-v6'});
  assert.equal(overrideProgress.completed,0,'an admin tier never fabricates reviewed completed rentals');
  assert.equal(overrideProgress.earnedLevel,1,'an admin tier leaves the earned Encore level intact');
  assert.equal(overrideProgress.level,3,'the admin tier is a separate effective access level');
  for (const [level,percent] of [[1,2],[2,4],[3,10]]) {
    const candidates=rentalBenefits.memberRentalBenefitCandidates({account:{...activePaidEncore,loyaltyPercent:percent,loyaltyLevel:level,loyaltyCompleted:level,loyaltyEligible:true},subtotalPence:10000,weekendSavingPence:700});
    const best=rentalBenefits.bestBenefit(candidates);
    const encoreSaving=percent*100;
    assert.equal(best.savingPence,Math.max(700,encoreSaving),`paid Pro vs Encore ${level} applies the larger saving`);
    assert.equal(best.kind,encoreSaving>700?'loyalty':'weekend',`paid Pro vs Encore ${level} records one winning benefit`);
    assert(best.savingPence<=700+encoreSaving,'membership and Encore savings are never added together');
  }
  const rentalSaving=rentalBenefits.memberRentalBenefitCandidates({account:{...activePaidEncore,loyaltyPercent:10},subtotalPence:10000,weekendSavingPence:0}).find(candidate=>candidate.kind==='loyalty').savingPence;
  const deliveryWins=rentalBenefits.membershipDeliveryBenefit(activePaidEncore,10000).discountPence;
  const encoreWins=rentalBenefits.membershipDeliveryBenefit(activePaidEncore,500).discountPence;
  assert.equal(deliveryWins,3000,'paid Pro delivery savings are calculated against the delivery price');
  assert.equal(encoreWins,150);
  assert.deepEqual(
    [
      rentalBenefits.bestBenefit([{kind:'delivery',savingPence:deliveryWins,label:'Member delivery saving'},{kind:'loyalty',savingPence:rentalSaving,label:'Encore saving'}]),
      rentalBenefits.bestBenefit([{kind:'delivery',savingPence:encoreWins,label:'Member delivery saving'},{kind:'loyalty',savingPence:rentalSaving,label:'Encore saving'}]),
    ].map(({kind,savingPence})=>[kind,savingPence]),
    [['delivery',deliveryWins],['loyalty',rentalSaving]],
    'checkout compares membership delivery and Encore by actual saving and never stacks them',
  );
  assert.equal(shared.membershipRentalBenefitsActiveNow({...activePaidEncore,membershipPaidThrough:undefined}),false,'Stripe active status without a verified paid-through period cannot unlock subscription rental perks');
  const weekendWins=rentalBenefits.bestBenefit(rentalBenefits.memberRentalBenefitCandidates({account:activePaidEncore,subtotalPence:10000,weekendSavingPence:800}));
  assert.equal(weekendWins.kind,'weekend');assert.equal(weekendWins.savingPence,800,'A larger paid-membership weekend saving beats Encore without stacking');
  const activeStudio={...activePaidEncore,membershipTier:'studio'};
  assert.equal(shared.tierByKey('studio').weekend,true,'Studio is the Premium plan and includes Pro weekend rates');
  assert.equal(rentalBenefits.memberRentalBenefitCandidates({account:activeStudio,subtotalPence:10000,weekendSavingPence:800}).find(candidate=>candidate.kind==='weekend').savingPence,800,'Paid Studio members receive the same weekend rate benefit as Pro');
  const weekendCandidates=account=>rentalBenefits.memberRentalBenefitCandidates({account,subtotalPence:10000,weekendSavingPence:800});
  assert.equal(weekendCandidates({...activePaidEncore,adminMembershipTier:'pro'}).find(candidate=>candidate.kind==='weekend').savingPence,0,'an admin-assigned Pro tier alone cannot unlock subscription-only weekend rates');
  assert.equal(weekendCandidates({...activePaidEncore,membershipAdminGranted:true}).find(candidate=>candidate.kind==='weekend').savingPence,0,'a manual membership grant alone cannot unlock subscription-only weekend rates');
  assert.equal(weekendCandidates({...activePaidEncore,stripeSubscriptionId:undefined,membershipSource:'collective-comp'}).find(candidate=>candidate.kind==='weekend').savingPence,0,'a complimentary membership is not a paid subscription for weekend pricing');
  assert.equal(weekendCandidates({...activePaidEncore,membershipStatus:'trialing',membershipPaidThrough:undefined,membershipTrialEnd:Date.now()+86400000}).find(candidate=>candidate.kind==='weekend').savingPence,0,'a free trial cannot unlock weekend pricing even after a clean rental');
  assert.equal(weekendCandidates({...activePaidEncore,membershipStatus:'past_due'}).find(candidate=>candidate.kind==='weekend').savingPence,0,'a non-active billing status cannot unlock weekend pricing');
  assert.equal(weekendCandidates({...activePaidEncore,membershipPaidThrough:Date.now()-1}).find(candidate=>candidate.kind==='weekend').savingPence,0,'an expired paid-through period cannot unlock weekend pricing');
  const paidButFirstRentalPending={...activePaidEncore,firstRentalPaidAt:Date.now(),membershipFirstCleanRentalCompletedAt:undefined,loyaltyEligible:false,loyaltyPercent:0};
  assert.equal(shared.membershipActiveNow(paidButFirstRentalPending),true,'billing remains active before the first rental');
  assert.equal(shared.membershipRentalBenefitsActiveNow(paidButFirstRentalPending),false,'paid billing and a first paid booking do not unlock recurring rental benefits yet');
  assert.equal(rentalBenefits.memberRentalBenefitCandidates({account:paidButFirstRentalPending,subtotalPence:10000,weekendSavingPence:800}).find(candidate=>candidate.kind==='weekend').savingPence,0);
  assert.equal(rentalBenefits.membershipDeliveryBenefit(paidButFirstRentalPending,1000).discountPence,0,'delivery benefits also wait for a clean completed rental');
  const recoveredExisting=await membershipRentalBenefitAccount(ctx,{...paidButFirstRentalPending,_id:returningMember._id,email:returningMember.email});
  assert.equal(shared.membershipRentalBenefitsActiveNow(recoveredExisting),true,'an existing confirmed rental is recovered even when the account marker was absent');
  const pendingOnly=put('accounts',{email:'pending-only@example.invalid',membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:Date.now()+86400000,stripeSubscriptionId:'sub-pending-only'});
  put('bookings',{accountId:pendingOnly._id,guestEmail:pendingOnly.email,status:'pending_verification',paidConfirmedAt:undefined,stripePaymentIntentId:'pi_pending_verification'});
  const pendingOnlyHistory=await membershipRentalBenefitAccount(ctx,pendingOnly);
  assert.equal(shared.membershipRentalBenefitsActiveNow(pendingOnlyHistory),false,'paid but unverified rentals do not unlock recurring perks');
  assert.equal(pendingOnlyHistory.membershipFirstCleanRentalCompletedAt,undefined,'a pending-verification Stripe payment intent is not a clean completed rental');
  const paidButUncollected=put('accounts',{email:'paid-uncollected@example.invalid',membershipActive:true,membershipTier:'pro',membershipStatus:'active',membershipPaidThrough:Date.now()+86400000,stripeSubscriptionId:'sub-paid-uncollected'});
  put('bookings',{accountId:paidButUncollected._id,guestEmail:paidButUncollected.email,status:'returned',paidConfirmedAt:completedAt-86400000,returnedAt:completedAt,actualReturnedAt:completedAt,lineItems:[{title:'Never collected',start:completedAt-86400000,end:completedAt,qty:1,lineTotal:50}],returnDecision:{actualReturnedAt:completedAt,damageKept:0,depositKept:0,chargeLate:false,inspection:[{key:'camera',title:'Camera',condition:'good',details:'',openCase:false}]}});
  const paidButUncollectedBenefits=await membershipRentalBenefitAccount(ctx,paidButUncollected);
  assert.equal(paidButUncollectedBenefits.membershipFirstCleanRentalCompletedAt,undefined,'a paid booking returned without pickup evidence is not a clean completed rental');
  assert.equal(shared.membershipRentalBenefitsActiveNow(paidButUncollectedBenefits),false,'payment and a clean-looking return cannot unlock perks without collection');
  const standalonePaid=put('accounts',{email:'standalone-paid@example.invalid',createdAt:Date.now()});
  const standaloneCheckout=await m.reserveCheckout.handler(ctx,{accountId:standalonePaid._id,tier:'pro',intro:'none',requestId:'standalone-paid',termsVersion:version});
  await m.bindCheckout.handler(ctx,{id:standaloneCheckout._id,sessionId:'cs_standalone_paid'});
  await m.syncSubscription.handler(ctx,{accountId:standalonePaid._id,subscriptionId:'sub_standalone_paid',tier:'pro',status:'active',subscriptionCreatedAt:Date.now(),cancelAtPeriodEnd:false,checkoutId:standaloneCheckout._id});
  assert.equal(shared.membershipRentalBenefitsActiveNow(standalonePaid),false,'standalone paid membership does not unlock rental perks before a clean completed rental');
  const sub = {id:'sub_first',customer:'cus_first',items:{data:[{id:'si_member'}]}};
  const line = {amount:4900,currency:'gbp',parent:{type:'subscription_item_details',subscription_item_details:{subscription:sub.id,proration:false,subscription_item:'si_member'}},period:{start:Math.floor(Date.now()/1000),end:Math.floor((Date.now()+30*86400000)/1000)},discount_amounts:[]};
  const invoice = {status:'paid',paid_out_of_band:false,currency:'gbp',amount_paid:24900,billing_reason:'subscription_create',customer:sub.customer,parent:{subscription_details:{subscription:sub.id}}};
  const rentalLine={...line,amount:20000,parent:{type:'invoice_item_details'}};
  const grant=billing.paidRecurringMembership(invoice,[rentalLine,line],sub);
  assert.equal(grant.paidMembershipPence,4900,'rental charge is excluded from monthly credit');
  assert.equal(billing.paidRecurringMembership({...invoice,paid_out_of_band:true},[line],sub),null,'a manually marked paid invoice cannot mint automatic subscription credit');
  assert.equal(billing.paidRecurringMembership(invoice,[{...line,period:{...line.period,start:Math.floor(Date.UTC(2026,8,1)/1000)}}],sub),null,'no historical invoice windfall before the policy starts');
  assert.equal(billing.paidRecurringMembership({...invoice,amount_paid:0},[line],sub),null);
  assert.equal(billing.paidRecurringMembership({...invoice,status:'open'},[line],sub),null);
  assert.equal(billing.paidRecurringMembership(invoice,[{...line,parent:{...line.parent,subscription_item_details:{...line.parent.subscription_item_details,proration:true}}}],sub),null);
  assert.equal(billing.paidRecurringMembership({...invoice,customer:'cus_other'},[line],sub),null,'a paid invoice for another Stripe customer cannot earn this account credit');
  assert.equal(billing.paidRecurringMembership({...invoice,parent:{subscription_details:{subscription:'sub_other'}}},[line],sub),null,'a paid invoice for another subscription cannot earn this subscription credit');
  assert.equal(billing.paidRecurringMembership(invoice,[{...line,parent:{...line.parent,subscription_item_details:{...line.parent.subscription_item_details,subscription:'sub_other'}}}],sub),null,'a line tied to another subscription cannot earn this subscription credit');
  assert.equal(billing.paidRecurringMembership({...invoice,billing_reason:'manual'},[line],sub),null,'a one-off paid invoice is not a recurring membership payment');
  await m.syncSubscription.handler(ctx,{accountId:account._id,subscriptionId:'sub_first',tier:'pro',status:'active',subscriptionCreatedAt:Date.now(),cancelAtPeriodEnd:false});
  const args={accountId:account._id,subscriptionId:'sub_first',invoiceId:'in_month1',...grant};
  const id=await m.grantPaidInvoice.handler(ctx,args);
  assert.equal(await m.grantPaidInvoice.handler(ctx,args),id);
  assert.equal(tables.get('credits').filter(c=>c.accountId===account._id).length,1);
  assert.equal(tables.get('credits').filter(c=>c.accountId===account._id).reduce((n,c)=>n+c.remaining,0),58.8);
  const standaloneGrant=await m.grantPaidInvoice.handler(ctx,{accountId:standalonePaid._id,subscriptionId:'sub_standalone_paid',invoiceId:'in_standalone_paid',...grant});
  assert(standaloneGrant);
  assert.equal(await bookings.availableCheckoutCredit.handler(ctx,{accountId:standalonePaid._id,kind:'earned'}),58.8,'paid monthly credit remains spendable while recurring discounts wait for a first confirmed rental');
  assert.equal(shared.paidDepositExempt(account),false,'paid billing without confirmed first-rental history cannot waive first-rental security');
  await m.grantPaidInvoice.handler(ctx,{...args,invoiceId:'in_month2',periodEnd:grant.periodEnd+30*86400000});
  assert.equal(tables.get('credits').filter(c=>c.accountId===account._id).length,2);
  assert.equal(tables.get('membership_credit_grants').filter(g=>g.bonusPence).length,0);
  const fresh=put('accounts',{email:'new@example.invalid'});await assert.rejects(m.reserveCheckout.handler(ctx,{accountId:fresh._id,tier:'plus',intro:'credit',requestId:'removed-offer',termsVersion:version}),/no longer available/);
  assert.equal(shared.monthlyCreditPence(1900,'plus'),2090);assert.equal(shared.monthlyCreditPence(4900,'pro'),5880);assert.equal(shared.monthlyCreditPence(9900,'studio'),12870);
  const foreign=put('accounts',{email:'foreign@example.invalid',createdAt:Date.now(),stripeSubscriptionId:'sub_other'});
  await assert.rejects(m.grantPaidInvoice.handler(ctx,{...args,accountId:foreign._id}),/ownership/);
  await m.syncSubscription.handler(ctx,{accountId:account._id,subscriptionId:'sub_first',tier:'pro',status:'canceled',subscriptionCreatedAt:Date.now(),cancelAtPeriodEnd:false});
  assert.equal(shared.paidDepositExempt(account),false);
  await assert.rejects(m.reserveCheckout.handler(ctx,{accountId:account._id,tier:'plus',intro:'trial',requestId:'again',termsVersion:version}),/once per/);
  console.log('Membership billing and clean-return benefit gates passed.');
})().catch(e=>{console.error(e);process.exitCode=1;});
