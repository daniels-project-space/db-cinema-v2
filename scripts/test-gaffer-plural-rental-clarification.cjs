const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');

for (const [alias, file] of Object.entries({
  '@/lib/pricing': 'src/lib/pricing.ts', '@/lib/membership': 'src/lib/membership.ts',
  '@/lib/dates': 'src/lib/dates.ts', '@/lib/mount': 'src/lib/mount.ts',
  '@/lib/compat': 'src/lib/compat.ts', '@/lib/kitRank': 'src/lib/kitRank.ts', '@/lib/site': 'src/lib/site.ts',
})) setMock(alias, load(file));

const rentals = [
  { _id: 'booking-sony', status: 'confirmed', lineItems: [{ title: 'Sony FX3 camera', start: '2035-11-07', end: '2035-11-08' }] },
  { _id: 'booking-canon', status: 'confirmed', lineItems: [{ title: 'Canon R5 camera', start: '2035-11-12', end: '2035-11-13' }] },
];
let settingsFixture = null;
setMock('convex/browser', { ConvexHttpClient: class {
  async query(name) {
    if (name === 'settings.get' && settingsFixture) return settingsFixture;
    if (name === 'accounts.me') return { name: 'Renter', membershipActive: false, favorites: [] };
    if (name === 'accounts.myBookings') return rentals;
    if (name === 'catalog.listListings' || name === 'catalog.byItemType') return [];
    throw Error(`No fixture for ${name}`);
  }
} });
let narration = '';
let changeHoursDuringGeneration = false;
let changeBookingDuringGeneration = false;
let generatedReply = 'I can check that rental.';
setMock('@/lib/ai', { generateBotObject: async ({ prompt }) => {
  if (prompt.startsWith('You parse')) return { intent: 'other', pricePref: 'any', cameraModel: '', subject: '', itemTypes: [] };
  narration = prompt;
  if (changeHoursDuringGeneration) { settingsFixture = { openingHours:'10:00–19:00', openingHoursConfigured:true, deliveryMaxKm:30 }; changeHoursDuringGeneration = false; }
  if (changeBookingDuringGeneration) { rentals[0].lineItems[0].pickupTime='11:00'; changeBookingDuringGeneration=false; }
  return { reply: generatedReply, suggestions: [], humanRequested: false, resolvedInquiry: false };
} });
process.env.OPENROUTER_API_KEY = 'isolated-fixture-no-provider-call';
const { handleChat } = load('src/lib/gaffer.ts');

(async () => {
  for (const [hours, configured, expected] of [['9am–10pm', true, /Usual hours: 09:00–22:00/i], ['09:00 to 22:00', true, /Usual hours: 09:00–22:00/i], ['09:00–22:00. PRIVATE FAKE SERVICE PROMISE', true, /can’t confirm the opening hours/i], ['09:00–22:00', false, /can’t confirm the opening hours/i]]) {
    settingsFixture={openingHours:hours,openingHoursConfigured:configured,deliveryMaxKm:30}; narration='';
    await handleChat({messages:[{role:'user',content:'Tell me about your company.'}]});
    assert.match(narration,expected,'The website model receives only validated opening-hours guidance');
    assert.doesNotMatch(narration,/PRIVATE FAKE SERVICE PROMISE/i);
  }
  settingsFixture=null;
  for (const channel of [undefined, 'email']) {
    settingsFixture={openingHours:'09:00–22:00. PRIVATE FAKE SERVICE PROMISE',openingHoursConfigured:true,deliveryMaxKm:30};
    generatedReply='We open at 9am. We hire cameras.';
    const result=await handleChat({channel,messages:[{role:'user',content:'When are you open, and what does your business do?'}]});
    assert.match(result.reply,/can’t confirm the opening hours.*rents cameras/is,`${channel ?? 'website'} provides a grounded company answer and reports unverified hours`);
    assert.doesNotMatch(result.reply,/9am|PRIVATE FAKE SERVICE PROMISE/i);
    assert.equal(result.resolvedInquiry,false);
    settingsFixture={openingHours:'09:00–22:00',openingHoursConfigured:true,deliveryMaxKm:30};
    generatedReply='We open at 7am. We hire cameras.';
    const mismatch=await handleChat({channel,messages:[{role:'user',content:'When are you open, and what does your business do?'}]});
    assert.match(mismatch.reply,/Usual hours: 09:00–22:00.*rents cameras/is,`${channel ?? 'website'} substitutes the saved hours and retains an independent grounded answer`);
    assert.doesNotMatch(mismatch.reply,/7am/i,'The model cannot override saved opening hours');
    for (const question of ['What are your hours?', 'What hours do you work?']) {
      const answer=await handleChat({channel,messages:[{role:'user',content:question}]});
      assert.match(answer.reply,/Usual hours: 09:00–22:00/i, question);
      assert.doesNotMatch(answer.reply,/7am/i);
    }
    const mixed=await handleChat({channel,messages:[{role:'user',content:'Do you set up the lights and what time do you open?'}]});
    assert.match(mixed.reply,/setup is not included.*Usual hours: 09:00–22:00/is, 'A mixed question keeps both verified hours and delivery scope');
    assert.doesNotMatch(mixed.reply,/7am/i);
    generatedReply='We welcome visitors from dawn until dusk. We hire FX3 cameras.';
    const adversarial=await handleChat({channel,messages:[{role:'user',content:'When are you open, and what cameras do you have?'}]});
    assert.doesNotMatch(adversarial.reply,/dawn|dusk|FX3/i, 'Unverified generated prose is not retained');
    assert.match(adversarial.reply,/Usual hours: 09:00–22:00.*\[catalogue\]\(\/gear\)/is,'The separate equipment question retains an actionable catalogue path');
    const collect=await handleChat({channel,messages:[{role:'user',content:'When can I collect my camera?'}]});
    assert.match(collect.reply,/\[your account\]\(\/account\).*handover details/is,'Collection questions direct renters to their own booking');
    assert.doesNotMatch(collect.reply,/09:00|22:00/, 'General hours are not presented as a booked pickup');
    assert.doesNotMatch(collect.reply,/dawn|dusk/i);
    for (const question of ['When is pickup?', 'Can I collect at 8am?']) {
      const answer=await handleChat({channel,messages:[{role:'user',content:question}]});
      assert.match(answer.reply,/your account.*handover details/is);
      assert.doesNotMatch(answer.reply,/8am|09:00|22:00|dawn|dusk/i);
    }
    const other=await handleChat({channel,messages:[{role:'user',content:'When are you open and can I bring my dog?'}]});
    assert.match(other.reply,/anything else in your question.*ask me here/i,'An unsupported separate question is not silently discarded');
    const human=await handleChat({channel,messages:[{role:'user',content:'When are you open and can I speak to a human?'}]});
    assert.match(human.reply,/contact the team/i);
    if(channel==='email')assert.equal(human.humanRequested,true,'An explicit human request remains escalated');
  }
  generatedReply='I can check that rental.';settingsFixture=null;
  settingsFixture={openingHours:'09:00–22:00',openingHoursConfigured:true,deliveryMaxKm:30};
  const savedRental={...rentals[0]};
  const now=Date.now();
  Object.assign(rentals[0], { fulfilment:'pickup', paidConfirmedAt:now, idVerifyStatus:'verified', idVerifiedAt:now, verificationProvider:'didit', idVerificationSource:'didit', verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}, handoverDetails:{pickupAddress:'PRIVATE ADDRESS',phone:'PRIVATE PHONE'}, lineItems:[{title:'Sony FX3 camera',qty:1,start:now+86400000,end:now+2*86400000,pickupTime:'10:00',returnTime:'18:00'}] });
  const pickupQuestion=[{role:'user',content:'When is my Sony FX3 pickup?'}];
  const authorizedPickup=await handleChat({token:'fixture',messages:pickupQuestion});
  assert.match(authorizedPickup.reply,/your account.*handover details/is,'The selected rental opens its current handover details in the account');
  assert.match(authorizedPickup.reply,/recorded pickup time is 10:00/i,'The current scoped pickup is shown after a second eligibility check');
  assert.equal(authorizedPickup.booking,null,'Internal booking metadata never leaves the handler');
  const emailPickup=await handleChat({channel:'email',messages:pickupQuestion},{booking:rentals[0]});
  assert.match(emailPickup.reply,/recorded pickup time is 10:00/i,'A verified booking-bound email can use the fenced rental snapshot');
  const voiceLikePickup=await handleChat({channel:'email',messages:pickupQuestion});
  assert.doesNotMatch(JSON.stringify(voiceLikePickup),/10:00|18:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Unbound voice follow-ups have no booking disclosure');
  assert.doesNotMatch(authorizedPickup.reply,/PRIVATE ADDRESS|PRIVATE PHONE/);
  for (const legs of ['one_way','round_trip',undefined]) {
    rentals[0].fulfilment='delivery'; rentals[0].deliveryLegs=legs;
    const deliveryPickup=await handleChat({token:'fixture',messages:pickupQuestion});
    assert.match(deliveryPickup.reply,/delivery or collection arrangements/i);
    assert.doesNotMatch(deliveryPickup.reply,/recorded pickup time|10:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Delivery must not be presented as in-person pickup');
    assert.doesNotMatch(JSON.stringify(deliveryPickup),/10:00|18:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Delivery response metadata does not disclose handover data');
  }
  rentals[0].fulfilment='pickup';
  changeBookingDuringGeneration=true;
  const revokedPickup=await handleChat({token:'fixture',messages:pickupQuestion});
  assert.doesNotMatch(revokedPickup.reply,/10:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'A changed pickup time cannot leak the stale value');
  assert.doesNotMatch(JSON.stringify(revokedPickup),/10:00|18:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Changed booking data does not leak through response metadata');
  rentals[0].lineItems[0].pickupTime='10:00';
  const anonymousPickup=await handleChat({messages:pickupQuestion});
  assert.doesNotMatch(anonymousPickup.reply,/10:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Anonymous visitors cannot inspect a renter’s booking');
  assert.doesNotMatch(JSON.stringify(anonymousPickup),/10:00|18:00|PRIVATE ADDRESS|PRIVATE PHONE/i);
  const ambiguousPickupResult=await handleChat({token:'fixture',messages:[{role:'user',content:'When is my pickup?'}]});
  assert.doesNotMatch(ambiguousPickupResult.reply,/10:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Multiple bookings must not be guessed');
  rentals[0].paidConfirmedAt=undefined;
  const unpaidPickup=await handleChat({token:'fixture',messages:pickupQuestion});
  assert.match(unpaidPickup.reply,/recorded pickup time is 10:00.*does not confirm the booking/i);
  assert.doesNotMatch(JSON.stringify(unpaidPickup),/18:00|PRIVATE ADDRESS|PRIVATE PHONE/i);
  narration='';
  await handleChat({token:'fixture',messages:[{role:'user',content:'Tell me about my Sony FX3 rental.'}]});
  assert.match(narration,/pickup 10:00; due back 18:00/i,"The owner’s selected times remain available for an unpaid rental");
  assert.match(narration,/selected times, not confirmation or permission to collect/i,"Selected times do not confirm an unpaid rental");
  assert.doesNotMatch(narration,/PRIVATE ADDRESS|PRIVATE PHONE/i,"Exact handover details remain gated while unpaid");
  rentals[0].paidConfirmedAt=now;
  const pendingRental={...rentals[0],idVerifyStatus:'pending'};
  Object.assign(rentals[0],pendingRental);
  const pendingPickupResult=await handleChat({token:'fixture',messages:pickupQuestion});
  assert.match(pendingPickupResult.reply,/recorded pickup time is 10:00.*does not confirm the booking/i);
  assert.doesNotMatch(JSON.stringify(pendingPickupResult),/18:00|PRIVATE ADDRESS|PRIVATE PHONE/i);
  rentals[0].idVerifyStatus='verified';
  rentals[0].idVerifiedAt=now-89.5*86400000;
  const expiredAtPickup=await handleChat({token:'fixture',messages:pickupQuestion});
  assert.match(expiredAtPickup.reply,/recorded pickup time is 10:00.*does not confirm the booking/i);
  assert.doesNotMatch(JSON.stringify(expiredAtPickup),/18:00|PRIVATE ADDRESS|PRIVATE PHONE/i);
  rentals[0].idVerifiedAt=now;
  rentals[0].lineItems.push({...rentals[0].lineItems[0],title:'Second camera',pickupTime:'11:00'});
  const mixedPickup=await handleChat({token:'fixture',messages:pickupQuestion});
  assert.doesNotMatch(JSON.stringify(mixedPickup),/10:00|11:00|18:00|PRIVATE ADDRESS|PRIVATE PHONE/i,'Different item times cannot be collapsed into one handover');
  rentals[0]=savedRental;
  settingsFixture=null;
  for (const channel of [undefined, 'email']) {
    settingsFixture={openingHours:'09:00–22:00',openingHoursConfigured:true,deliveryMaxKm:30}; changeHoursDuringGeneration=true;
    const result=await handleChat({channel,messages:[{role:'user',content:'Tell me about your company.'}]});
    assert.match(result.reply,/Business information changed.*ask again/i,`${channel ?? 'website'} discards an answer generated with old hours`);
    assert.deepEqual(result.cards,[]);
    assert.equal(result.resolvedInquiry,false);
    assert.doesNotMatch(result.reply,/09:00|22:00|19:00/);
  }
  settingsFixture=null;
  for (const channel of [undefined, 'email']) {
    const setup = await handleChat({ channel, messages: [{role:'user',content:'Can you deliver my camera?'},{role:'assistant',content:'We can deliver the equipment.'},{role:'user',content:'Can you set it up?'}] });
    assert.match(setup.reply,/does not set it up/i, `The ${channel ?? 'website'} handler resolves a contextual setup question`);
    assert.equal(setup.hoursEvidence, 'no-hours-used-v1', 'A deterministic reply that never used hours carries the explicit versioned marker');
    const accountSetup = await handleChat({ channel, messages: [{role:'user',content:'I need help with my account.'},{role:'assistant',content:'I can help with account setup.'},{role:'user',content:'Can you set it up?'}] });
    assert.doesNotMatch(accountSetup.reply,/transports the equipment|does not set it up/i, 'Account setup is not treated as an equipment service');
    for (const question of ['Does delivery include setting up the lights?', 'Can the courier put my camera together?', 'Could you deliver and mount the camera?']) {
      const result = await handleChat({ channel, messages: [{role:'user',content:question}] });
      assert.match(result.reply,/does not set it up/i, `${channel ?? 'website'} handler answers ${question}`);
    }
    for (const question of ['Can you set up my account?', 'Can you install my software?', 'How do I set up the camera myself?', 'Can you set up the payment for the camera rental?', 'Can you install the camera app on my phone?']) {
      const result = await handleChat({ channel, messages: [{role:'user',content:question}] });
      assert.doesNotMatch(result.reply,/transports the equipment|does not set it up/i, `Preserves self-help: ${question}`);
    }
  }
  const documentQuestion = {role:'user',content:'Did my passport pass the verification check?'};
  const clarification = await handleChat({token:'fixture',messages:[documentQuestion]});
  assert.match(clarification.reply,/which rental is this for/i);
  const documentThread = [documentQuestion,{role:'assistant',content:clarification.reply},{role:'user',content:'Canon R5'}];
  const [sonyRecord, canonRecord] = rentals.map(rental => ({...rental}));
  Object.assign(rentals[0],{idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  Object.assign(rentals[1],{idVerificationSource:'didit',verificationChecks:{identity:'review',selfie:'approved',address:'waiting'}});
  try {
    for (const [access, scopedContext] of [[{token:'fixture'},undefined],[{channel:'email'},{booking:rentals[1]}]]) {
      narration = '';
      const documentStatus = await handleChat({...access,messages:documentThread},scopedContext);
      assert.match(documentStatus.reply,/Didit photo id check is under review/i);
      assert.match(documentStatus.reply,/can't confirm whether that particular file/i);
      assert.match(documentStatus.reply,/account\/verification\/booking-canon/);
      assert.doesNotMatch(documentStatus.reply,/booking-sony/);
      assert.equal(narration,'','The identified rental’s document status must come from the deterministic grouped check');
    }
    const wrongEmail = await handleChat({channel:'email',messages:documentThread},{booking:rentals[0]});
    assert.doesNotMatch(wrongEmail.reply,/check is passed|booking-sony/);
    const checking = await handleChat({channel:'email',messages:documentThread},{booking:{...rentals[1],diditProviderPendingRevision:0}});
    assert.match(checking.reply,/latest verification result is being checked/);
    assert.doesNotMatch(checking.reply,/check is under review/);
    const afterStaff = await handleChat({token:'fixture',messages:[documentQuestion,{role:'assistant',author:'owner',content:clarification.reply},documentThread[2]]});
    assert.doesNotMatch(afterStaff.reply,/check is under review|booking-canon/);
  } finally {
    [sonyRecord,canonRecord].forEach((original,index) => {
      delete rentals[index].idVerificationSource;
      delete rentals[index].verificationChecks;
      Object.assign(rentals[index],original);
    });
  }
  const offered = { ...rentals[0], pendingLateOffer: { awaitingRenterAcceptance: true, accepted: false } };
  const verificationHistory = [
    { role: 'user', content: 'My Didit upload is stuck' },
    { role: 'assistant', content: 'Please open verification and uploads.' },
    { role: 'user', content: 'It still isn’t working' },
    { role: 'assistant', content: 'Please open verification in your browser.' },
    { role: 'user', content: 'The button is still missing.' },
  ];
  const verificationEmail = await handleChat({ channel: 'email', messages: verificationHistory }, { booking: { ...offered, idVerifyStatus: 'manual_review' }, customerName: 'Renter' });
  assert.match(verificationEmail.reply, /recorded as needing review/i, 'A repeated verification follow-up uses the selected email rental status');
  const otherVerificationEmail = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'My Canon R5 rental Didit upload is stuck' },
    { role: 'assistant', content: 'Please open verification and uploads.' },
    { role: 'user', content: 'It still isn’t working' },
  ] }, { booking: { ...offered, idVerifyStatus: 'manual_review' }, customerName: 'Renter' });
  assert.doesNotMatch(otherVerificationEmail.reply, /recorded as needing review/i, 'A different rental must not inherit the scoped email verification status');
  const otherNamedVerificationEmail = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'My Canon R5 Didit upload is stuck' },
    { role: 'assistant', content: 'Please open verification and uploads.' },
    { role: 'user', content: 'It still isn’t working' },
  ] }, { booking: { ...offered, idVerifyStatus: 'manual_review' }, customerName: 'Renter' });
  assert.doesNotMatch(otherNamedVerificationEmail.reply, /recorded as needing review/i, 'A differently named item must not inherit the scoped email verification status');
  const otherStockReviewEmail = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Why is my Canon R5 verification pending?' },
  ] }, { booking: { ...offered, stockReviewPending: true }, customerName: 'Renter' });
  assert.doesNotMatch(otherStockReviewEmail.reply, /check the equipment/i, 'A different named rental must not inherit this email booking’s stock review');
  const otherStockReviewFollowUp = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Is my Sony FX3 rental confirmed?' },
    { role: 'assistant', content: 'The Sony rental is being checked.' },
    { role: 'user', content: 'What about my Canon R5 verification?' },
  ] }, { booking: { ...offered, stockReviewPending: true }, customerName: 'Renter' });
  assert.doesNotMatch(otherStockReviewFollowUp.reply, /check the equipment/i, 'An explicit new item in a follow-up cannot inherit the earlier rental’s stock review');
  const scopedStockReviewFollowUp = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Is my Sony FX3 rental confirmed?' },
    { role: 'assistant', content: 'The Sony rental is being checked.' },
    { role: 'user', content: 'What about my Sony FX3 verification?' },
  ] }, { booking: { ...offered, stockReviewPending: true }, customerName: 'Renter' });
  assert.match(scopedStockReviewFollowUp.reply, /check the equipment/i, 'The scoped rental still receives its actual stock-review explanation');
  const otherStockReviewContext = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Can you check my Canon R5 rental?' },
    { role: 'assistant', content: 'What would you like to know about your Canon rental?' },
    { role: 'user', content: 'And what about verification?' },
  ] }, { booking: { ...offered, stockReviewPending: true }, customerName: 'Renter' });
  assert.doesNotMatch(otherStockReviewContext.reply, /check the equipment/i, 'A follow-up to another rental cannot inherit this booking’s stock-review state');
  const otherPendingContext = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Can you check my Canon R5 rental?' },
    { role: 'assistant', content: 'What would you like to know about your Canon rental?' },
    { role: 'user', content: 'Why is verification pending?' },
  ] }, { booking: { ...offered, stockReviewPending: true, idVerifyStatus: 'manual_review' }, customerName: 'Renter' });
  assert.doesNotMatch(otherPendingContext.reply, /check the equipment/i, 'A pending verification follow-up cannot inherit another rental’s stock state');
  assert.doesNotMatch(otherPendingContext.reply, /recorded as needing review/i, 'A pending verification follow-up cannot inherit another rental’s provider status');
  const switchedBack = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Can you check my Canon R5 rental?' },
    { role: 'assistant', content: 'Which rental would you like checked?' },
    { role: 'user', content: 'What about my Sony FX3 verification?' },
  ] }, { booking: { ...offered, stockReviewPending: true }, customerName: 'Renter' });
  assert.match(switchedBack.reply, /check the equipment/i, 'An explicit current rental takes precedence over an older conflicting rental');
  const afterOwnerBoundary = await handleChat({ channel: 'email', messages: [
    { role: 'user', content: 'Can you check my Canon R5 rental?' },
    { role: 'assistant', author: 'owner', content: 'I have checked the other issue.' },
    { role: 'user', content: 'Why is verification pending?' },
  ] }, { booking: { ...offered, stockReviewPending: true }, customerName: 'Renter' });
  assert.match(afterOwnerBoundary.reply, /check the equipment/i, 'A human reply ends the previous customer context');
  await assert.doesNotReject(() => handleChat({ messages: [{ role: 'user', content: 42 }] }), 'Malformed public message content must not crash verification processing');
  const afterHumanReply = await handleChat({ channel: 'email', messages: [
    ...verificationHistory.slice(0, 2),
    { role: 'assistant', author: 'owner', content: 'I will look into this for you.' },
    { role: 'user', content: 'It still isn’t working' },
  ] }, { booking: { ...offered, idVerifyStatus: 'manual_review' }, customerName: 'Renter' });
  assert.doesNotMatch(afterHumanReply.reply, /recorded as needing review/i, 'A human email reply fences off stale verification context');
  const urgentEmail = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'I broke the camera. Can I extend my Sony FX3 rental?' }] }, { booking: offered, customerName: 'Renter' });
  assert.equal(urgentEmail.humanRequested, true, 'An urgent mixed email is marked for the team');
  assert.doesNotMatch(urgentEmail.reply, /late-return offer/i, 'An offer cannot replace an urgent issue');
  const urgentWeb = await handleChat({ messages: [{ role: 'user', content: 'I am in danger. Can I extend my Sony FX3 rental?' }] });
  assert.match(urgentWeb.reply, /call 999/i);
  assert.match(urgentWeb.reply, /contact the team/i, 'Public chat does not claim to have initiated a human handoff');
  const previousKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const noKeyInjury = await handleChat({ channel: 'email', messages: [{ role: 'user', content: "I'm injured and need help." }] });
  assert.equal(noKeyInjury.humanRequested, true, 'An urgent email escalates even when the model is unavailable');
  assert.match(noKeyInjury.reply, /call 999/i);
  const smartApostropheInjury = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'I’m injured and need help.' }] });
  assert.equal(smartApostropheInjury.humanRequested, true);
  assert.match(smartApostropheInjury.reply, /call 999/i);
  const mixedPolicyInjury = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'What happens if the camera is damaged but I’m injured right now?' }] });
  assert.equal(mixedPolicyInjury.humanRequested, true);
  assert.match(mixedPolicyInjury.reply, /call 999/i);
  const hypotheticalInjury = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'What if I’m injured? I broke the camera.' }] });
  assert.equal(hypotheticalInjury.humanRequested, true);
  assert.doesNotMatch(hypotheticalInjury.reply, /call 999/i);
  const collapseEmail = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'Someone has collapsed.' }] });
  assert.equal(collapseEmail.humanRequested, true);
  assert.match(collapseEmail.reply, /call 999/i);
  const noKeyCancel = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'Please cancel my booking.' }] }, { booking: offered });
  assert.equal(noKeyCancel.humanRequested, true, 'A cancellation is not lost when the model is unavailable');
  const noKeyPublic = await handleChat({ messages: [{ role: 'user', content: 'I am hurt.' }] });
  assert.match(noKeyPublic.reply, /call 999/i);
  const smartApostrophePublic = await handleChat({ messages: [{ role: 'user', content: 'I’m hurt.' }] });
  assert.match(smartApostrophePublic.reply, /call 999/i);
  process.env.OPENROUTER_API_KEY = previousKey;
  const emailOffer = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'Can I extend my Sony FX3 rental?' }] }, { booking: offered, customerName: 'Renter' });
  assert.match(emailOffer.reply, /sent a late-return offer.*review it there/i);
  assert.match(emailOffer.reply, /dates have not changed/i);
  assert.match(emailOffer.reply, /\[Open this rental conversation\]\(https:\/\/dbcinemarentals\.com\/account\?rental=booking-sony#chat\)/,
    'a late-return offer email links directly to the exact renter-owned rental conversation');
  const expiredOffer = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'Can I extend my Sony FX3 rental?' }] }, { booking: { ...offered, pendingLateOffer: { awaitingRenterAcceptance: false, accepted: false } }, customerName: 'Renter' });
  assert.match(expiredOffer.reply, /earlier late-return offer/i);
  assert.match(expiredOffer.reply, /rental=booking-sony#chat/, 'an expired offer still links to the conversation where the team can check its status');
  const unrelated = await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'Can I extend my Canon R5 rental?' }] }, { booking: offered, customerName: 'Renter' });
  assert.doesNotMatch(unrelated.reply, /late-return offer/i, 'a different rental cannot inherit the scoped offer');
  assert.doesNotMatch(unrelated.reply, /rental=booking-sony/, 'an unrelated rental request never receives another rental’s chat link');
  const readiness = [{ role: 'user', content: 'When will my kit be ready?' }];
  const selectedRentalThread = [{ role: 'user', content: 'Can you check my Sony FX3 rental?' }, { role: 'assistant', content: 'I found that rental.' }];
  for (const question of ['Could I collect at 10am instead?', 'Can we return at 18:30 instead?']) {
    await handleChat({ token: 'fixture', messages: [...selectedRentalThread, { role: 'user', content: question }] });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `${question}: a proposed time retains the selected rental`);
    assert.doesNotMatch(narration, /Items:.*Canon R5/, 'the proposed time must not select another rental');
    assert.match(narration, /Never promise a reschedule/, 'the change still requires approval');
    await handleChat({ channel: 'email', messages: [...selectedRentalThread, { role: 'user', content: question }] }, { booking: rentals[0], customerName: 'Renter' });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'trusted email retains the same rental');
    await handleChat({ token: 'fixture', messages: [{ role: 'user', content: question }] });
    assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a generic proposed time alone must not expose a rental');
    await handleChat({ token: 'fixture', messages: [selectedRentalThread[0], { role: 'assistant', content: 'I recommend the RED Komodo instead.' }, { role: 'user', content: question }] });
    assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a recommendation does not inherit the earlier rental');
  }
  for (const question of ['Can I collect an hour earlier?', 'Could we pick up a little later?', 'Can I drop off a bit earlier?']) {
    const thread = [...selectedRentalThread, { role: 'user', content: question }];
    await handleChat({ token: 'fixture', messages: thread });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `${question}: use the selected rental`);
    assert.doesNotMatch(narration, /Items:.*Canon R5/, 'do not expose a different rental');
    assert.match(narration, /Never promise a reschedule/, 'a request cannot be represented as an approved change');
    await handleChat({ channel: 'email', messages: thread }, { booking: rentals[0], customerName: 'Renter' });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'the trusted email handler retains the same rental');
  }
  const pickupChange = [
    { role:'user', content:'Can you move my Sony FX3 pickup time?' },
    { role:'assistant', content:'What time would you like to collect your Sony FX3 rental?' },
  ];
  for (const answer of ['10:30 please', 'Tomorrow at 10:30 please']) {
    const messages = [...pickupChange, { role:'user', content:answer }];
    narration='';
    const signedIn = await handleChat({ token:'fixture', messages });
    assert.equal(narration,'',"The verified schedule clarification needs no model suggestion");
    assert.match(signedIn.reply,/request a different pickup time.+check availability and approve.+Nothing has changed yet/s);
    assert.match(signedIn.reply,/rental=booking-sony#chat/,"The signed-in widget retains only the selected booking");
    assert.doesNotMatch(signedIn.reply,/Canon|booking-canon|10:30/,"A proposed time is never represented as approved");
    assert.deepEqual(signedIn.cards,[],"A proposed handover time is not a catalogue or availability result");
    const email = await handleChat({ channel:'email', messages },{booking:rentals[0],customerName:'Renter'});
    assert.match(email.reply,/rental=booking-sony#chat/,"Confirmed email routing reuses only the selected booked rental");
    assert.deepEqual(email.cards,[]);
    const unverified=await handleChat({ messages });
    assert.doesNotMatch(narration,/Signed-in renter's rental record/,"An unauthenticated caller cannot obtain rental facts from wording alone");
    assert.doesNotMatch(unverified.reply,/rental=booking-/);
    assert.match(unverified.reply,/check the right booking/,"Unauthenticated timing fragments do not fall through to a model response");
    const other=await handleChat({ channel:'email', messages },{booking:rentals[1],customerName:'Renter'});
    assert.doesNotMatch(narration,/Signed-in renter's rental record/,"A different verified email thread cannot inherit this booking");
    assert.doesNotMatch(other.reply,/rental=booking-/);
  }
  const activePickup = await handleChat({ channel:'email',messages:[...pickupChange,{role:'user',content:'At 10:30'}] }, {
    booking:{...rentals[0],status:'active'},customerName:'Renter',
  });
  assert.match(activePickup.reply,/already started.+pickup time can’t be changed/,"A short reply cannot reopen pickup after handover has started");
  assert.doesNotMatch(activePickup.reply,/request a different/);
  const pendingPickup = await handleChat({ channel:'email',messages:[...pickupChange,{role:'user',content:'At 10:30'}] }, {
    booking:{...rentals[0],status:'pending_verification'},customerName:'Renter',
  });
  assert.match(pendingPickup.reply,/once the rental is confirmed/,"An unconfirmed rental receives status guidance");
  assert.doesNotMatch(pendingPickup.reply,/request a different/);
  const ambiguousPickup = await handleChat({ token:'fixture',messages:[
    {role:'user',content:'Can you move my pickup time?'},{role:'assistant',content:'What time would you like to collect your rental?'},
    {role:'user',content:'At 10:30 please'},
  ] });
  assert.match(ambiguousPickup.reply,/which rental is this for/i,"A timing fragment does not resolve an ambiguous owned-rental selection");
  assert.doesNotMatch(ambiguousPickup.reply,/rental=booking-/);
  const cancellation = await handleChat({ token: 'fixture', messages: [...selectedRentalThread, { role: 'user', content: 'What happens if I cancel?' }] });
  assert.match(cancellation.reply, /can.t verify the signed cancellation terms/i, 'a follow-up checks the selected rental, rather than losing its booking context');
  await handleChat({ token: 'fixture', messages: [...selectedRentalThread, { role: 'user', content: 'How much would I get back?' }] });
  assert.match(narration, /Signed-in renter.s rental record 1:.*Sony FX3/s, 'a money-back follow-up keeps the uniquely selected rental');
  assert.doesNotMatch(narration, /Items:.*Canon R5/, 'a money-back follow-up never pulls another rental');
  const ambiguousRefund = await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'If I cancel a rental, how much would I get back?' }] });
  assert.match(ambiguousRefund.reply, /which rental/i, 'an unspecified cancellation refund must identify the rental before giving an outcome');
  const originalCancellation = rentals.map(rental => ({...rental}));
  Object.assign(rentals[0], {
    idVerifyStatus: 'verified', verificationApprovalProven: true, idVerificationSource: 'didit', verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' }, verificationExpiresAt: Date.now() + 30 * 86400000,
    lineItems: [{ ...rentals[0].lineItems[0], start: Date.now() + 86400000, end: Date.now() + 2 * 86400000 }],
    cancellation: { termsVersion: '2026-11-v36', termsText: 'Signed terms', policy: 'store_credit' },
  });
  Object.assign(rentals[1], {
    idVerifyStatus: 'verified', verificationApprovalProven: true, idVerificationSource: 'didit', verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' }, verificationExpiresAt: Date.now() + 30 * 86400000,
    lineItems: [{ ...rentals[1].lineItems[0], start: Date.now() + 86400000, end: Date.now() + 2 * 86400000 }],
    cancellation: { termsVersion: '2026-10-v16', termsText: 'Different signed terms', policy: 'full_refund' },
  });
  try {
    const question = {role:'user', content:'Can I get a refund if I cancel my rental?'};
    const clarify = await handleChat({token:'fixture', messages:[question]});
    assert.equal(clarify.resolvedInquiry,false);
    const continued = [question,{role:'assistant',content:clarify.reply},{role:'user',content:'Sony FX3'}];
    for (const [access, scopedContext] of [[{token:'fixture'},undefined],[{channel:'email'},{booking:rentals[0]}]]) {
      narration = '';
      const eligibility = await handleChat({...access,messages:continued},scopedContext);
      assert.match(eligibility.reply,/account-credit-only window.*2026-11-v36/i);
      assert.match(eligibility.reply,/nothing has been cancelled or credited/i);
      assert.match(eligibility.reply,/rental=booking-sony/);
      assert.doesNotMatch(eligibility.reply,/2026-10-v16/);
      assert.equal(eligibility.resolvedInquiry,true);
      assert.equal(narration,'','The identified rental’s signed terms do not depend on model interpretation');
    }
    const unrelated = await handleChat({channel:'email',messages:continued},{booking:rentals[1]});
    assert.doesNotMatch(unrelated.reply,/full-refund window|2026-10-v16|rental=booking-/);
    const human = await handleChat({token:'fixture',messages:[question,{role:'assistant',author:'owner',content:clarify.reply},continued[2]]});
    assert.doesNotMatch(human.reply,/account-credit-only window|rental=booking-/);
    const pending = await handleChat({channel:'email',messages:continued},{booking:{...rentals[0],diditProviderPendingRevision:0}});
    assert.match(pending.reply,/latest verification result is being checked/);
    assert.doesNotMatch(pending.reply,/account-credit-only window/);
    assert.equal(pending.resolvedInquiry,false);
    const future = {role:'user',content:'Would I get a refund if I cancel tomorrow?'};
    const futureClarification = await handleChat({token:'fixture',messages:[future]});
    const futureResult = await handleChat({token:'fixture',messages:[future,{role:'assistant',content:futureClarification.reply},{role:'user',content:'Sony FX3'}]});
    assert.match(futureResult.reply,/can't confirm the cancellation outcome for that date/i);
    assert.doesNotMatch(futureResult.reply,/account-credit-only window/);
  } finally {
    originalCancellation.forEach((previous,index) => {
      for (const key of ['idVerifyStatus','verificationApprovalProven','idVerificationSource','verificationChecks','verificationExpiresAt','cancellation']) delete rentals[index][key];
      Object.assign(rentals[index],previous);
    });
  }
  await handleChat({ token: 'fixture', messages: readiness });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'multiple owned rentals must be clarified before answering a readiness question');
  for (const question of ['When does the booking end?', 'What items are in the rental?', 'How much did the booking cost?']) {
    await handleChat({ token: 'fixture', messages: [{ role: 'user', content: question }] });
    assert.match(narration, /question does not identify a saved rental uniquely/, `${question} must clarify which rental`);
  }
  const secondRental = rentals.pop();
  for (const question of ['When does the booking end?', 'What items are in the rental?', 'How much did the booking cost?']) {
    await handleChat({ token: 'fixture', messages: [{ role: 'user', content: question }] });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `${question} must use the only saved rental`);
    await handleChat({ channel: 'email', messages: [{ role: 'user', content: question }] }, { booking: rentals[0], customerName: 'Renter' });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `${question} must use the trusted email rental`);
  }
  await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'How does the booking process work?' }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a general booking-process question does not infer a private rental');
  await handleChat({ token: 'fixture', messages: readiness });
  assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'the actual chat handler sends the unique owned rental as readiness context');
  assert.doesNotMatch(narration, /question does not identify a saved rental uniquely/, 'a unique owned rental needs no identity clarification');
  await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'When is the camera ready?' }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a generic product question does not receive private rental facts');
  await handleChat({ channel: 'email', messages: readiness }, { booking: rentals[0], customerName: 'Renter' });
  assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'the actual email handler uses its trusted rental for a readiness question');
  await handleChat({ channel: 'email', messages: [{ role: 'user', content: 'When is the camera ready?' }] }, { booking: rentals[0], customerName: 'Renter' });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a generic email product question does not use the trusted rental as an inferred answer');
  rentals.push(secondRental);
  for (const question of ['When do I need to bring my FX3 back?', 'When should I bring my Sony FX3 back?']) {
    await handleChat({ token: 'fixture', messages: [{ role: 'user', content: question }] });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `${question}: the named rented item selects its booking`);
    assert.doesNotMatch(narration, /Items:.*Canon R5/, 'a different booking is never used for the return question');
    await handleChat({ channel: 'email', messages: [{ role: 'user', content: question }] }, { booking: rentals[0], customerName: 'Renter' });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'the trusted email booking also answers the return question');
  }
  await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'When should I bring my Sony FX6 back?' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unknown item cannot select an unrelated booking');
  const redRental = { _id: 'booking-red', status: 'confirmed', lineItems: [{ title: 'RED Komodo cinema camera', start: '2035-11-15', end: '2035-11-16' }] };
  rentals.push(redRental);
  const redQuestion = [{ role: 'user', content: 'When should I bring my RED Komodo back?' }];
  await handleChat({ token: 'fixture', messages: redQuestion });
  assert.match(narration, /Signed-in renter's rental record 1:.*RED Komodo/s, 'an unnumbered item name selects the matching rental');
  assert.doesNotMatch(narration, /Items:.*Sony FX3/, 'the selected unnumbered item excludes other rentals');
  await handleChat({ channel: 'email', messages: redQuestion }, { booking: redRental, customerName: 'Renter' });
  assert.match(narration, /Signed-in renter's rental record 1:.*RED Komodo/s, 'trusted email recognizes the same named item');
  rentals.push({ ...redRental, _id: 'booking-red-other' });
  await handleChat({ token: 'fixture', messages: redQuestion });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'duplicate named rentals require clarification');
  rentals.pop();
  rentals.pop();
  await handleChat({ token: 'fixture', messages: redQuestion });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unknown unnumbered item cannot select a different rental');
  const savedSecond = rentals.pop();
  await handleChat({ token: 'fixture', messages: redQuestion });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unknown unnumbered item cannot select the sole unrelated rental');
  rentals.push(savedSecond);
  for (const question of ['Can I return it on 12 November 2035?', 'What about returning it on 12 November 2035?', 'Can I bring it back on 12 November 2035?', 'Can I return on 12 November 2035 instead?', 'Could I collect on 12 November 2035 instead?']) {
    const thread = [{role:'user',content:'Can you check my Sony FX3 rental?'},{role:'assistant',content:'I found that rental.'},{role:'user',content:question}];
    await handleChat({token:'fixture',channel:'email',messages:thread});
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `${question}: a proposed return date stays with the previously selected rental`);
    assert.doesNotMatch(narration, /Items:.*Canon R5/, 'another booking on the proposed date must not be selected');
    await handleChat({channel:'email',messages:thread},{booking:rentals[0],customerName:'Renter'});
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'the trusted email thread retains its actual booked item');
    assert.doesNotMatch(narration, /question does not identify a saved rental uniquely/, 'a proposed return date is not mistaken for a different booked period');
  }
  const proposedPickup = 'Could I collect on 12 November 2035 instead?';
  await handleChat({ token: 'fixture', messages: [{ role: 'user', content: proposedPickup }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a proposed date without a previous rental does not select an existing booking');
  await handleChat({ token: 'fixture', messages: [selectedRentalThread[0], { role: 'assistant', content: 'I recommend the RED Komodo instead.' }, { role: 'user', content: proposedPickup }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a proposed pickup for a recommendation does not inherit a stale rental');
  const messages = [
    { role: 'user', content: 'Can I get a refund for my rental?' },
    { role: 'assistant', content: 'Which of your rentals do you mean?' },
    { role: 'user', content: 'Sony FX3' },
  ];
  await handleChat({ token: 'fixture', messages });
  assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'the real chat handler supplies the selected rental to narration');
  assert.doesNotMatch(narration, /Items:.*Canon R5/, 'the unrelated rental is not presented as the selected rental');
  assert.doesNotMatch(narration, /question does not identify a saved rental uniquely/, 'a unique clarification is not treated as ambiguous');
  await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'When is my Canon rental due back?' }] });
  assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'a direct brand-only question selects the correct rental');
  assert.doesNotMatch(narration, /Items:.*Sony FX3/, 'a direct brand-only question does not include another rental');
  const originalLines=rentals[0].lineItems;
  rentals[0].pickupTime='09:00';rentals[0].returnTime='19:00';
  rentals[0].lineItems=[{...originalLines[0],pickupTime:undefined,returnTime:undefined},{title:'Sony FX3 monitor',qty:1,start:'2035-11-07',end:'2035-11-08',pickupTime:null,returnTime:null}];
  await handleChat({token:'fixture',messages:[{role:'user',content:'When is my Sony FX3 rental due back?'}]});
  assert.match(narration,/Sony FX3 camera.*pickup 09:00; due back 19:00/,'an owned item with omitted clocks inherits its recorded booking defaults');
  assert.match(narration,/Sony FX3 monitor.*pickup time not recorded; return time not recorded/,'explicit null item clocks remain unknown rather than inheriting defaults');
  assert.doesNotMatch(narration,/PRIVATE ADDRESS|PRIVATE PHONE/i,'Exact handover details remain separately gated');
  assert.doesNotMatch(narration,/Items:.*Canon R5/,'another rental cannot supply a missing time');
  rentals[0].lineItems=originalLines;delete rentals[0].pickupTime;delete rentals[0].returnTime;
  const canon = rentals.pop();
  await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'When is my Canon rental due back?' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unmatched brand does not use the only saved rental');
  rentals.push(canon);
  for (const answer of ['Sony', 'the Sony one please', 'Canon booking']) {
    await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: answer }] });
    assert.match(narration, new RegExp(`Signed-in renter's rental record 1:.*${answer.toLowerCase().includes('canon') ? 'Canon R5' : 'Sony FX3'}`, 's'), 'a unique brand-only answer identifies the rental');
    assert.doesNotMatch(narration, /question does not identify a saved rental uniquely|Signed-in renter's rental record 2:/, 'only the identified rental is selected');
  }
  for (const answer of ['Sony or Canon', 'the RED one', 'Sony R6']) {
    await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: answer }] });
    assert.match(narration, /question does not identify a saved rental uniquely/, 'conflicting or unmatched clarification never guesses a rental');
  }
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'Sony' }, { role: 'assistant', content: 'Your Sony rental is confirmed.' }, { role: 'user', content: 'What about its price?' }] });
  assert.doesNotMatch(narration, /question does not identify a saved rental uniquely|Signed-in renter's rental record 2:/, 'the brand-selected rental remains selected on a follow-up');
  const otherThread = [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'What about the other one?' }];
  await handleChat({ token: 'fixture', messages: otherThread });
  assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'the actual handler switches to the other rental');
  assert.doesNotMatch(narration, /Items:.*Sony FX3/, 'the old rental does not leak into the other rental response');
  await handleChat({ token: 'fixture', messages: [...otherThread, { role: 'assistant', content: 'I can check that rental.' }, { role: 'user', content: 'And its return time?' }] });
  assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'the real handler keeps the other rental selected on the next turn');
  await handleChat({ token: 'fixture', messages: [...otherThread.slice(0, -1), { role: 'user', content: 'What about the other one, the Sony FX3?' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'a conflicting named rental requires clarification');
  rentals.push({ _id: 'booking-another-sony', status: 'confirmed', lineItems: [{ title: 'Sony FX6 camera', start: '2035-11-20', end: '2035-11-21' }] });
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'Sony' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'a brand shared by two rentals requires further clarification');
  rentals.pop();
  for (const question of ['Which one do you mean?', 'Which of them should I check?']) {
    await handleChat({ token: 'fixture', messages: [messages[0], { role: 'assistant', content: question }, messages[2]] });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'a natural pronoun clarification selects the named rental');
    assert.doesNotMatch(narration, /Items:.*Canon R5/, 'pronoun clarification does not select the other rental');
  }
  await handleChat({ token: 'fixture', messages: [messages[0], { role: 'assistant', content: 'I recommend the Sony FX3 or Canon R5. Which one do you prefer?' }, messages[2]] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a recommendation question does not expose a similarly named rental');
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'November 12' }] });
  assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'month-first clarification selects the matching rental in the real chat handler');
  assert.doesNotMatch(narration, /Items:.*Sony FX3/, 'month-first clarification does not expose the wrong rental');
  const originalSonyLines = rentals[0].lineItems;
  rentals[0].lineItems = [{ ...originalSonyLines[0], end: '2035-11-14' }];
  try {
    for (const [content, item, other] of [
      ['Can you check my booking with pickup on 12 November?', 'Canon R5', 'Sony FX3'],
      ['Can you check my booking with collection on 12/11/2035?', 'Canon R5', 'Sony FX3'],
      ['Can you check my booking with return on 14 November?', 'Sony FX3', 'Canon R5'],
      ['Can you check my booking with scheduled drop-off on 13 November?', 'Canon R5', 'Sony FX3'],
    ]) {
      narration = '';
      await handleChat({ token: 'fixture', messages: [{ role: 'user', content }] });
      assert.match(narration, new RegExp(`Signed-in renter's rental record 1:.*${item}`, 's'), 'A stated handover date selects the rental with that boundary');
      assert.doesNotMatch(narration, new RegExp(`Items:.*${other}`, 's'));
    }
    narration = '';
    await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'Can you check my booking with pickup on 13 November?' }] });
    assert.match(narration, /stated date does not match/, 'A date during a rental cannot stand in for its actual pickup date');
    await handleChat({ token: 'fixture', messages: [{ role: 'user', content: 'Can you check my Sony FX3 booking with pickup on 12 November?' }] });
    assert.match(narration, /stated date does not match/, 'The pickup date must match the named rental too');
    await handleChat({ token: 'fixture', messages: [messages[0], messages[1], { role: 'user', content: 'Pickup on 12 November' }] });
    assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'A short answer may identify the scheduled boundary');
    assert.doesNotMatch(narration, /Items:.*Sony FX3/);
  } finally {
    rentals[0].lineItems = originalSonyLines;
  }
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'R5' }] });
  assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'a short camera model identifies its rental in the chat handler');
  assert.doesNotMatch(narration, /Items:.*Sony FX3/, 'a short camera model never selects an unrelated rental');
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'R6' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unknown short camera model requires clarification');
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'November 12, 2036' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'a different year requires clarification');
  await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'What about its price?' }] });
  assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'a possessive follow-up retains the selected rental');
  assert.doesNotMatch(narration, /Items:.*Canon R5/, 'a possessive follow-up does not select another rental');
  const paymentStatusFollowUp = [{ role: 'user', content: 'Can you check my Sony FX3 rental?' }, { role: 'assistant', content: 'Your rental is confirmed. Your payment was successful.' }, { role: 'user', content: 'And the return time?' }];
  await handleChat({ token: 'fixture', messages: paymentStatusFollowUp });
  assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'chat preserves the selected rental after its payment status');
  assert.doesNotMatch(narration, /Items:.*Canon R5/, 'the other rental is not used for the return time');
  await handleChat({ token: 'fixture', messages: [
    { role: 'user', content: 'Can you check my Sony FX3 rental?' },
    { role: 'assistant', content: 'Your Sony FX3 rental is confirmed. Your Canon R5 rental is also confirmed.' },
    { role: 'user', content: 'And the return time?' },
  ] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'the real handler asks which rental after a reply discussing both');
  assert.doesNotMatch(narration, /Signed-in renter's rental record 1:/, 'no rental facts are supplied for an ambiguous follow-up');
  await handleChat({ token: 'fixture', messages: [
    { role: 'user', content: 'Can you check my Sony FX3 rental?' },
    { role: 'assistant', content: 'Your Sony FX3 rental is confirmed and your Canon R5 rental is confirmed.' },
    { role: 'user', content: 'And the return time?' },
  ] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'two rentals in one sentence also require clarification');
  await handleChat({ token: 'fixture', messages: [
    { role: 'user', content: 'Can you check my Sony FX3 rental?' },
    { role: 'assistant', content: 'Your Canon R5 rental is confirmed.' },
    { role: 'user', content: 'And the return time?' },
  ] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'a conflicting assistant rental requires clarification');
  assert.doesNotMatch(narration, /Signed-in renter's rental record 1:/, 'a conflicting assistant reply cannot select the earlier rental');
  await handleChat({ token: 'fixture', messages: [
    { role: 'user', content: 'Can you check my Sony FX3 rental?' },
    { role: 'assistant', content: 'Your Canon R6 rental is confirmed.' },
    { role: 'user', content: 'And the return time?' },
  ] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unknown rental in the assistant reply also requires clarification');
  assert.doesNotMatch(narration, /Signed-in renter's rental record 1:/, 'an unknown assistant rental cannot revive earlier booking facts');
  await handleChat({ channel: 'email', messages: paymentStatusFollowUp }, { booking: rentals[0], customerName: 'Renter' });
  assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, 'trusted email preserves the rental after its payment status');
  for (const question of ['What about the dates?', 'How about the items?', 'And what about the status?']) {
    await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: question }] });
    assert.match(narration, /Signed-in renter's rental record 1:.*Sony FX3/s, `the actual handler supplies the selected rental for ${question}`);
    assert.doesNotMatch(narration, /Items:.*Canon R5/, 'the unrelated rental is not used for a follow-up');
    await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'I recommend the RED Komodo instead.' }, { role: 'user', content: question }] });
    assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'an assistant recommendation prevents reusing old rental facts');
  }
  for (const question of ['What about my other rental?', 'Can I cancel another booking?']) {
    await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: question }] });
    assert.match(narration, /question does not identify a saved rental uniquely/, 'a request about a different rental requires clarification instead of reusing the previous rental');
    await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: question }, { role: 'assistant', content: 'Which rental do you mean?' }, { role: 'user', content: 'And the price?' }] });
    assert.match(narration, /question does not identify a saved rental uniquely/, 'an unresolved switch remains ambiguous on the next follow-up');
  }
  await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'What about my other rental, the Canon R5?' }] });
  assert.match(narration, /Signed-in renter's rental record 1:.*Canon R5/s, 'an explicitly identified different rental is selected');
  assert.doesNotMatch(narration, /Items:.*Sony FX3/, 'the old rental is not selected when the renter names another');
  await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'For your next shoot, I recommend the RED Komodo instead.' }, { role: 'user', content: 'What about its price?' }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'an assistant-led recommendation does not bind its price to an earlier rental');
  await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'For your next shoot, I recommend the RED Komodo instead.' }, { role: 'user', content: 'What about its delivery?' }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a delivery question about an assistant recommendation does not inherit the earlier rental');
  await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your booking is confirmed. Another option is the Sony FX6.' }, { role: 'user', content: 'What about its price?' }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a new item after a booking update does not inherit the selected rental');
  for (const content of ['Your booking is confirmed. The RED Komodo costs £100.', 'I recommend the RED Komodo instead. Let me know.', 'Your rental is confirmed, and the RED Komodo costs £100.']) {
    await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content }, { role: 'user', content: 'What about its price?' }] });
    assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'a mixed-topic answer cannot bind an ambiguous price to the rental');
  }
  await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'For your next shoot, I recommend the RED Komodo instead.' }, { role: 'user', content: 'Can I extend it?' }] });
  assert.doesNotMatch(narration, /Signed-in renter's rental record/, 'an ambiguous extension after a recommendation does not inherit the selected rental');
  await handleChat({ token: 'fixture', messages: [...messages.slice(0, -1), { role: 'user', content: 'RED Komodo' }] });
  assert.match(narration, /question does not identify a saved rental uniquely/, 'an unknown answer still asks for clarification');
  const futureCancellation = await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'Would I get a refund if I cancel tomorrow?' }] });
  assert.match(futureCancellation.reply, /can't confirm the cancellation outcome for that date/i, 'multi-turn site and email handler cannot present today’s cancellation window as tomorrow’s');
  const fewDaysCancellation = await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'Would I get a refund if I cancel in a few days?' }] });
  assert.match(fewDaysCancellation.reply, /can't confirm the cancellation outcome for that date/i, 'the general handler must not use today’s cancellation window for an imprecise future date');
  const hoursFromNowCancellation = await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'Would I get a refund if I cancel 48 hours from now?' }] });
  assert.match(hoursFromNowCancellation.reply, /can't confirm the cancellation outcome for that date/i, 'the general handler must not apply the present window to a future hour');
  const yesterdayCancellation = await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'Would I get a refund if I cancelled yesterday?' }] });
  assert.match(yesterdayCancellation.reply, /can't confirm.*past cancellation/i, 'the general handler must not apply the current window to yesterday');
  const weekdayCancellation = await handleChat({ token: 'fixture', messages: [...messages, { role: 'assistant', content: 'Your Sony FX3 rental is confirmed.' }, { role: 'user', content: 'Would I get a refund if I cancel on Friday?' }] });
  assert.match(weekdayCancellation.reply, /can't confirm the cancellation outcome for that date/i, 'site and email handlers must not reuse today’s window for a named weekday');
  console.log('PASS plural rental clarification reaches the chat handler without guessing');
})().catch((error) => { console.error(error); process.exitCode = 1; });
