const assert=require('node:assert/strict');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
const sourceRollout={SOURCE_LEVEL_FENCE_READY:false};
setMock("../shared/verificationSourceRollout",sourceRollout);
setMock("../../shared/verificationSourceRollout",sourceRollout);
setMock("../verificationArchive",{assertVerificationArchive:async()=>{}});
const {rentalHandoverLabel,rentalClockLabel}=load('shared/rentalHandover.ts'),{groupRentalKit}=load('src/lib/rentalKit.ts');
const {LEO_SUPPORT_PHONE,TRAFALGAR_PICKUP_ADDRESS,TRAFALGAR_PICKUP_INSTRUCTIONS}=load('convex/lib/pickupLocation.ts');
const operations=load('convex/rentalOperations.ts'),chat=load('convex/rentalChat.ts'),directChat=load('convex/chat.ts'),accounts=load('convex/accounts.ts');
process.env.ADMIN_TOKEN='qa-owner';
const day=Date.UTC(2026,9,23),listing=put('listings',{title:'QA lens',itemType:'lens',components:[]});
const account=put('accounts',{email:'qa@example.invalid'});
put('sessions',{token:'qa-renter',accountId:account._id,expiresAt:Date.now()+60000});
const stranger=put('accounts',{email:'other@example.invalid'});
put('sessions',{token:'qa-stranger',accountId:stranger._id,expiresAt:Date.now()+60000});
const line=(extra={})=>({listingId:listing._id,title:'QA lens',start:day,end:day+86400000,qty:1,lineTotal:10,...extra});
const booking=put('bookings',{accountId:account._id,status:'pending_payment',lineItems:[line({pickupTime:'10:00',returnTime:'18:00'})],fulfilment:'pickup',subtotal:10,total:10,depositAmount:0});
const deliveryBooking=put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_payment',lineItems:[line({pickupTime:'10:00'})],fulfilment:'delivery',address:'Private QA delivery address',deliveryLegs:'two_way',subtotal:10,total:10,depositAmount:0});
const ctx={db};
(async()=>{
 assert.equal(rentalHandoverLabel(booking,'pickup'),'10:00','Item clocks do not disappear when global clock is absent');
 assert.equal(rentalHandoverLabel(booking,'return'),'18:00');
 assert.equal(rentalHandoverLabel(booking,'pickup',true),'23 Oct 2026 · 10:00','Admin summaries include the actual day even for a single time');
 const mixed={lineItems:[line({pickupTime:'10:00',returnTime:'18:00'}),line({pickupTime:'16:00',returnTime:'20:00'})],pickupTime:'09:00',returnTime:'17:00'};
 assert.equal(rentalHandoverLabel(mixed,'pickup'),'23 Oct 2026 · 10:00 / 23 Oct 2026 · 16:00','Separate intraday collections retain both windows');
 assert.equal(groupRentalKit(mixed.lineItems).length,2,'Distinct intraday hires cannot collapse into one clock/quantity row');
 assert.equal(groupRentalKit([...mixed.lineItems,line({pickupTime:'10:00',returnTime:'18:00',qty:2})])[0].qty,3,'Only genuinely matching windows combine quantities');
 const unknown={lineItems:[line({pickupTime:null,returnTime:''})],pickupTime:'09:00',returnTime:'17:00'};
 assert.equal(rentalHandoverLabel(unknown,'pickup'),'Time to confirm','Explicit unknown cannot inherit a different booking clock');assert.equal(rentalHandoverLabel(unknown,'return'),'Time to confirm');
 assert.equal(rentalHandoverLabel({lineItems:[line()],pickupTime:'00:00',returnTime:'23:30'},'pickup'),'00:00','Confirmed midnight is a real clock');
 assert.equal(rentalClockLabel('TBD'),'Time to confirm');assert.equal(rentalClockLabel('25:00'),'Time to confirm');
 assert.equal(rentalHandoverLabel({lineItems:[]},'return'),'Dates need review');
 const spring=Date.UTC(2026,2,29), autumn=Date.UTC(2026,9,25);
 for (const date of [spring,autumn]) {
  const handover={lineItems:[line({start:date,end:date,pickupTime:'01:30',returnTime:'18:00'})]};
  assert.match(rentalHandoverLabel(handover,'pickup',true),/Time to confirm$/,'Ambiguous or skipped London clock times are never presented as confirmed');
  assert.equal(rentalHandoverLabel(handover,'return'),'18:00','An independently valid return time remains visible');
 }
 assert.equal(rentalHandoverLabel({lineItems:[line({start:day,end:day-86400000})]},'pickup',true),'Dates need review');
 const reversedClock={lineItems:[line({start:day,end:day,pickupTime:'19:00',returnTime:'18:00'})]};
 assert.equal(rentalHandoverLabel(reversedClock,'pickup'),'Time to confirm');
 assert.equal(rentalHandoverLabel(reversedClock,'return'),'Time to confirm');
 const twoDays={lineItems:[line({pickupTime:'10:00'}),line({start:day+86400000,end:day+2*86400000,pickupTime:'10:00'})]};
 assert.equal(rentalHandoverLabel(twoDays,'pickup'),'23 Oct 2026 · 10:00 / 24 Oct 2026 · 10:00','Same clock across different dates remains distinct');
 let details=await operations.details.handler(ctx,{token:'qa-owner',bookingId:booking._id});assert.equal(rentalHandoverLabel(details,'pickup'),'10:00');
 const receiptsBooking=put('bookings',{status:'active',lineItems:[line({lineInstanceId:'camera-line',qty:3})],fulfilment:'pickup',subtotal:30,total:30,depositAmount:0});
 put('rental_handover_receipts',{bookingId:receiptsBooking._id,requestId:'first-receipt',items:[{lineInstanceId:'camera-line',quantity:1}],actor:'admin',createdAt:Date.now()});
 put('rental_handover_receipts',{bookingId:receiptsBooking._id,requestId:'second-receipt',items:[{lineInstanceId:'camera-line',quantity:1}],actor:'admin',createdAt:Date.now()});
 const receiptDetails=await operations.details.handler(ctx,{token:'qa-owner',bookingId:receiptsBooking._id});
 assert.equal(receiptDetails.handoverHistoryComplete,true);assert.equal(receiptDetails.handedOverByLine['camera-line'],2,'Admin sees accumulated recorded quantities');
 put('rental_handover_receipts',{bookingId:receiptsBooking._id,requestId:'correction-receipt',items:[{lineInstanceId:'camera-line',quantity:-1}],actor:'admin',correctionReason:'Recorded twice',createdAt:Date.now()});
 assert.equal((await operations.details.handler(ctx,{token:'qa-owner',bookingId:receiptsBooking._id})).handedOverByLine['camera-line'],1,'Admin sees corrected quantities');
 const malformed=put('bookings',{status:'active',lineItems:[line({lineInstanceId:'bad-line',qty:1})],fulfilment:'pickup',subtotal:10,total:10,depositAmount:0});
 put('rental_handover_receipts',{bookingId:malformed._id,requestId:'bad-receipt',items:[{lineInstanceId:'bad-line',quantity:-1}],actor:'admin',correctionReason:'Invalid',createdAt:Date.now()});
 const invalidDetails=await operations.details.handler(ctx,{token:'qa-owner',bookingId:malformed._id});assert.equal(invalidDetails.handoverHistoryComplete,false);assert.deepEqual(invalidDetails.handedOverByLine,{},'Corrupt aggregate is never shown as a real quantity');
 assert.equal(await operations.details.handler(ctx,{token:'qa-renter',bookingId:receiptsBooking._id}),null,'Renter cannot read admin handover receipts');
 for(let index=0;index<499;index++)put('rental_handover_receipts',{bookingId:receiptsBooking._id,requestId:`extra-${index}`,items:[],actor:'admin',createdAt:Date.now()});
 const overflow=await operations.details.handler(ctx,{token:'qa-owner',bookingId:receiptsBooking._id});assert.equal(overflow.handoverHistoryComplete,false);assert.deepEqual(overflow.handedOverByLine,{},'A truncated history never appears complete');
 booking.pickupTime='09:00';booking.returnTime='17:00';booking.lineItems=[line(),line({pickupTime:'16:00',returnTime:'20:00'})];
 const before=JSON.stringify(booking);
 details=await operations.details.handler(ctx,{token:'qa-owner',bookingId:booking._id});assert.deepEqual(details.lineItems.map(l=>l.pickupTime),['09:00','16:00']);
 const owner=await chat.getConversation.handler(ctx,{token:'qa-owner',admin:true,bookingId:booking._id});
 const renter=await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id});
 assert.equal(renter.status,'pending_payment','Selected times do not imply confirmation');
 assert.deepEqual(renter.items.map(l=>l.returnTime),['17:00','20:00'],'The renter can see their selected return times before confirmation');
 assert.equal(await chat.getConversation.handler(ctx,{token:'qa-stranger',bookingId:booking._id}),null,'Another renter cannot read the selected times');
 assert.equal(JSON.stringify(renter).includes(TRAFALGAR_PICKUP_ADDRESS),false,'Pending rental does not disclose the pickup address');
 assert.equal(JSON.stringify(renter).includes(LEO_SUPPORT_PHONE),false,'Pending rental does not disclose the handover phone');
 assert.deepEqual(owner.items.map(l=>l.returnTime),['17:00','20:00']);assert.deepEqual(renter.items.map(l=>l.pickupTime),['09:00','16:00']);assert.equal(renter.searchText,undefined,'Admin-only chat search context is not included in renter responses');assert.equal(renter.lastRenterAt,undefined);assert.equal(JSON.stringify(booking),before,'Presentation cannot rewrite authoritative rental or financial data');
 assert.equal(renter.handoverDetails,null,'An unpaid, unverified booking hides the address and phone');
 const staleVerificationCard=put('messages',{accountId:account._id,bookingId:deliveryBooking._id,sender:'system',text:'Verification approved. Your pickup map and support contact are below.',meta:{kind:'verification_update',status:'verified',supportPhone:LEO_SUPPORT_PHONE,pickupMapUrl:'https://www.google.com/maps/search/The+Grand+Building'}});
 const staleConfirmation=put('messages',{accountId:account._id,bookingId:deliveryBooking._id,sender:'system',text:'Your rental is confirmed. Location: Private QA delivery address. Call Leo +44 7933 019849.',meta:{kind:'booking_confirmation',bookingId:deliveryBooking._id,stage:'confirmed'}});
 const closedGateMessages=await chat.messages.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id,paginationOpts:{numItems:20,cursor:null}});
 const closedGateJson=JSON.stringify(closedGateMessages.page);
 assert.doesNotMatch(closedGateJson,/\+44 7933 019849|Private QA delivery address|google\.com\/maps\/search/i,'Historical chat messages cannot re-expose protected contact/location details after the live handover gate closes');
 assert.equal(closedGateMessages.page.find(m=>m._id===staleVerificationCard._id).meta.supportPhone,undefined,'The renter message API strips stale phone metadata');
 assert.equal(closedGateMessages.page.find(m=>m._id===staleVerificationCard._id).meta.pickupMapUrl,undefined,'The renter message API strips stale map links');
 assert.match(closedGateMessages.page.find(m=>m._id===staleConfirmation._id).text,/being updated/i,'Stale booking-confirmation copy is replaced with a safe current-state notice');
 const pageArgs={token:'qa-renter',paginationOpts:{numItems:10,cursor:null}};
 const deliveryFromChatMine=async()=> (await chat.mine.handler(ctx,{token:'qa-renter'})).find(item=>item._id===deliveryBooking._id);
 const deliveryFromChatPage=async()=> (await chat.minePage.handler(ctx,pageArgs)).page.find(item=>item._id===deliveryBooking._id);
 const deliveryFromAccount=async()=> (await accounts.myBookings.handler(ctx,{token:'qa-renter'})).find(item=>item._id===deliveryBooking._id);
 const deliveryFromAccountPage=async()=> (await accounts.myBookingsPage.handler(ctx,pageArgs)).page.find(item=>item._id===deliveryBooking._id);
 const assertDeliveryDetailsHidden=async(label)=>{
  const chatView=await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id});
  const chatMineView=await deliveryFromChatMine();
  const chatPageView=await deliveryFromChatPage();
  const accountView=await deliveryFromAccount();
  const pageView=await deliveryFromAccountPage();
  assert.equal(chatView.handoverDetails,null,`${label}: renter chat hides handover details`);
  assert.equal(chatMineView.handoverDetails,null,`${label}: renter chat list hides handover details`);
  assert.equal(chatPageView.handoverDetails,null,`${label}: paginated renter chat list hides handover details`);
  assert.equal(accountView.handoverDetails,null,`${label}: account rental hides handover details`);
  assert.equal(accountView.address,null,`${label}: account rental does not expose its raw delivery address`);
  assert.equal(pageView.handoverDetails,null,`${label}: paginated account rental hides handover details`);
  assert.equal(pageView.address,null,`${label}: paginated account rental does not expose its raw delivery address`);
 };
 await assertDeliveryDetailsHidden('An unpaid delivery rental');
 deliveryBooking.status='pending_verification';deliveryBooking.paidConfirmedAt=Date.now();deliveryBooking.idVerifyStatus='verified';deliveryBooking.verificationProvider='didit';deliveryBooking.idVerificationSource='didit';deliveryBooking.idVerifiedAt=Date.now();deliveryBooking.verificationChecks={identity:'approved',selfie:'approved',address:'approved'};
 await assertDeliveryDetailsHidden('A paid, verified rental that is not yet confirmed');
 deliveryBooking.status='confirmed';deliveryBooking.verificationChecks.address='needs_review';
 await assertDeliveryDetailsHidden('A failed verification');
 deliveryBooking.verificationChecks.address='approved';
 const diditAccountView=await deliveryFromAccount(),diditPageView=await deliveryFromAccountPage(),diditChatView=await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id});
 assert.equal(diditChatView.items[0].pickupTime,'10:00','The selected pickup time remains visible after approval');
 const diditChatMineView=await deliveryFromChatMine(),diditChatPageView=await deliveryFromChatPage();
 for (const view of [diditAccountView,diditPageView,diditChatView,diditChatMineView,diditChatPageView]) {
  assert.notEqual(view.handoverDetails,null,'A paid, confirmed Didit-approved rental reveals handover details');
  assert.equal(view.handoverDetails.pickupAddress,'Private QA delivery address');
  assert.equal(view.handoverDetails.phone,LEO_SUPPORT_PHONE);
 }
 const originalDeliveryLegs=deliveryBooking.deliveryLegs;
 for(const [legs,expected] of [[undefined,null],["one_way",TRAFALGAR_PICKUP_ADDRESS],["round_trip","Private QA delivery address"]]){
  deliveryBooking.deliveryLegs=legs;
  for(const view of [await deliveryFromAccount(),await deliveryFromAccountPage(),await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id}),await deliveryFromChatMine(),await deliveryFromChatPage()]){
   assert.equal(view.handoverDetails.returnAddress,expected,'all renter projections agree on the recorded return leg');
   assert.equal(view.handoverDetails.pickupInstructions,null,'a courier delivery never carries Trafalgar Square meeting instructions');
   assert.equal(view.handoverDetails.returnInstructions??null,legs==='one_way'?TRAFALGAR_PICKUP_INSTRUCTIONS:null,'one-way delivery attaches the meeting instructions to the in-person return');
  }
 }
 deliveryBooking.deliveryLegs=originalDeliveryLegs;
 for(const view of [diditAccountView,diditPageView]){
  assert.equal(view.address,'Private QA delivery address','A paid, confirmed Didit-approved rental can expose its address in account projections');
  assert.equal(view.idVerifiedAt,deliveryBooking.idVerifiedAt,'the account projection carries the timestamp required by the shared Gaffer gate');
 }
 const openGateMessages=await chat.messages.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id,paginationOpts:{numItems:20,cursor:null}});
 assert.equal(diditChatView.handoverDetails.phone,LEO_SUPPORT_PHONE,'Current handover details expose the phone after all gates pass');
 assert.equal(openGateMessages.page.find(m=>m._id===staleVerificationCard._id).meta.supportPhone,undefined,'An unversioned historical verification update cannot restore old contact actions');
 assert.equal(openGateMessages.page.find(m=>m._id===staleVerificationCard._id).meta.pickupMapUrl,undefined,'An approved delivery never restores a stale in-person pickup map');
 deliveryBooking.idVerificationSource='manual';deliveryBooking.verificationProvider=undefined;deliveryBooking.verificationChecks=undefined;
 assert.equal((await deliveryFromAccount()).handoverDetails,null,'A legacy manual verification label cannot bypass the booking-level Didit approval gate');
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id})).handoverDetails,null,'Chat keeps delivery details private when only legacy manual verification is recorded');
 const revokedGateMessages=await chat.messages.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id,paginationOpts:{numItems:20,cursor:null}});
 assert.doesNotMatch(JSON.stringify(revokedGateMessages.page),/\+44 7933 019849|Private QA delivery address|google\.com\/maps\/search/i,'Historical chat details are redacted again if the authoritative Didit gate is no longer satisfied');
 deliveryBooking.idVerificationSource='didit';deliveryBooking.verificationProvider='didit';deliveryBooking.verificationChecks={identity:'approved',selfie:'approved',address:'approved'};deliveryBooking.diditManualDecisionAt=Date.now();
 assert.notEqual((await deliveryFromAccount()).handoverDetails,null,'A final Didit approval following the provider human-review workflow unlocks the paid, confirmed rental');
 assert.equal(await chat.getConversation.handler(ctx,{token:'qa-renter',admin:true,bookingId:deliveryBooking._id}),null,'A renter session cannot request the admin conversation projection');
 assert.equal(await chat.messages.handler(ctx,{token:'qa-renter',admin:true,bookingId:deliveryBooking._id,paginationOpts:{numItems:5,cursor:null}}),null,'A renter session cannot request admin message context');
 const {londonRentalInstant}=load('shared/rentalWindow.ts');
 const today=Math.floor(Date.now()/86400000)*86400000,next=today+86400000;
 const activeSplit=put('bookings',{...booking,_id:'bookings-split-rental',status:'active',guestEmail:account.email,pickedUpAt:Date.now()-1000,paidConfirmedAt:Date.now()-30000,verificationProvider:'didit',idVerificationSource:'didit',diditSessionId:'synthetic-split',idVerifyStatus:'verified',idVerifiedAt:londonRentalInstant(next,'10:00')-90*86400000,verificationEvidenceRevision:1,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[line({lineInstanceId:'first',start:today-86400000,end:next+86400000,pickupTime:'10:00'}),line({lineInstanceId:'later',start:next,end:next+86400000,pickupTime:'10:00'})]});
 put('rental_handover_receipts',{bookingId:activeSplit._id,items:[{lineInstanceId:'first',quantity:1}]});
 const originalApproval=put('messages',{accountId:account._id,bookingId:activeSplit._id,sender:'system',text:'Approved. See the pickup map.',meta:{kind:'verification_update',status:'verified',verificationRevision:1,supportPhone:LEO_SUPPORT_PHONE,pickupMapUrl:'https://www.google.com/maps/search/The+Grand+Building'}});
 const returnReminder=put('messages',{accountId:account._id,bookingId:activeSplit._id,sender:'system',text:'Return your collected kit at 18:00.',meta:{kind:'rental_chat_reminder',reminderKind:'return'}});
 for(const sourceReady of [true,false]){
  sourceRollout.SOURCE_LEVEL_FENCE_READY=sourceReady;
  const expected=sourceReady?'needs_verification':'unknown';
  const chatScope={token:'qa-renter',bookingId:activeSplit._id};
  const projections=[
   await chat.getConversation.handler(ctx,chatScope),
   (await chat.mine.handler(ctx,{token:'qa-renter'})).find(row=>row._id===activeSplit._id),
   (await chat.minePage.handler(ctx,pageArgs)).page.find(row=>row._id===activeSplit._id),
   (await accounts.myBookings.handler(ctx,{token:'qa-renter'})).find(row=>row._id===activeSplit._id),
   (await accounts.myBookingsPage.handler(ctx,pageArgs)).page.find(row=>row._id===activeSplit._id),
  ];
  for(const view of projections){
   assert.equal(view.laterPickupStatus,expected,'all renter entry points use the receipt-scoped later pickup status');
   assert.equal(view.handoverDetails.pickupAddress,null,'remaining pickup is not cleared');
   assert.equal(view.handoverDetails.pickupInstructions,null);
   assert.equal(view.handoverDetails.returnAddress,TRAFALGAR_PICKUP_ADDRESS,'the collected kit still needs to be returned');
   assert.equal(view.handoverDetails.returnInstructions,TRAFALGAR_PICKUP_INSTRUCTIONS);
   assert.equal(view.handoverDetails.phone,LEO_SUPPORT_PHONE);
  }
  for(const view of projections.slice(-2)) assert.deepEqual(view.lineItems.map(item=>item.handedOver),[1,0],'both authenticated account calendar routes receive the exact collected quantities');
  const history=(await chat.messages.handler(ctx,{...chatScope,paginationOpts:{numItems:10,cursor:null}})).page;
  const approval=history.find(message=>message._id===originalApproval._id);
  assert.equal(approval.meta.pickupMapUrl,undefined,'historical approval cannot offer a current pickup map');
  assert.equal(approval.meta.status,'verified','the recorded first verification remains approved');
  const accountHistory=await directChat.myThread.handler(ctx,chatScope);
  assert.equal(accountHistory.find(message=>message._id===originalApproval._id).meta.pickupMapUrl,undefined,'the general chat read path follows the same pickup gate');
  assert.equal(history.find(message=>message._id===returnReminder._id).text,returnReminder.text,'the return reminder stays intact');
 }
 sourceRollout.SOURCE_LEVEL_FENCE_READY=true;
 activeSplit.idVerifiedAt+=86400000;
 const activeSplitReady=await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:activeSplit._id});
 assert.equal(activeSplitReady.laterPickupStatus,'ready','a renewed approval covers the remaining pickup');
 assert.equal(activeSplitReady.handoverDetails.pickupAddress,TRAFALGAR_PICKUP_ADDRESS,'the current authorized pickup directions return when coverage is proven');
 sourceRollout.SOURCE_LEVEL_FENCE_READY=false;
 const foreignRead=await chat.getConversation.handler(ctx,{token:'qa-stranger',bookingId:deliveryBooking._id});
 assert.equal(foreignRead,null,'A different renter cannot read this rental conversation');
 assert.equal(await chat.getConversation.handler(ctx,{token:'qa-stranger',bookingId:'invalid-booking-id'}),foreignRead,'Invalid and foreign IDs are indistinguishable');
 await assert.rejects(chat.markRead.handler(ctx,{token:'qa-stranger',bookingId:deliveryBooking._id,through:staleVerificationCard._id}),/not available to your account/,'Foreign rental writes remain unauthorized');
 assert.equal((await accounts.myBookings.handler(ctx,{token:'qa-stranger'})).some(item=>item._id===deliveryBooking._id),false,'Account rentals remain scoped to the authenticated session');
 assert.deepEqual(await chat.adminInbox.handler(ctx,{token:'qa-renter'}),{authorized:false,items:[]},'Admin inbox remains token-gated');
 assert.deepEqual(await chat.adminRenterIdentity.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id}),{authorized:false,email:null},'Private renter identity remains token-gated');
 assert.deepEqual(await chat.adminPage.handler(ctx,{token:'qa-renter',paginationOpts:{numItems:5,cursor:null}}),{page:[],isDone:true,continueCursor:''},'Admin rental page remains token-gated');
 assert.equal(await chat.getGeneralConversation.handler(ctx,{token:'qa-renter',accountId:account._id}),null,'General admin chat details remain token-gated');
 assert.deepEqual(await chat.generalOwnerPage.handler(ctx,{token:'qa-renter',paginationOpts:{numItems:5,cursor:null}}),{page:[],isDone:true,continueCursor:''},'General admin chat list remains token-gated');
 assert.equal(await chat.unreadTotals.handler(ctx,{token:'qa-renter',admin:true}),0,'Admin unread totals fail closed for a renter token');
 assert.deepEqual(await chat.unreadBreakdown.handler(ctx,{token:'qa-renter',admin:true}),{rentals:0,general:0},'Admin unread breakdown fails closed for a renter token');
 await assert.rejects(chat.setHandler.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id,gaffer:false}),/unauthorized/,'Renter cannot switch chat ownership or expose admin takeover controls');
 await assert.rejects(chat.markRead.handler(ctx,{token:'qa-renter',admin:true,bookingId:deliveryBooking._id,through:'forged-message'}),/unauthorized/,'Renter cannot update the owner read state');
 await assert.rejects(chat.sendOwner.handler(ctx,{token:'qa-renter',bookingId:deliveryBooking._id,text:'Forged admin reply'}),/unauthorized/,'Renter cannot send an owner-authored message');
 booking.status='confirmed';booking.paidConfirmedAt=Date.now();booking.idVerifyStatus='required';booking.verificationExpiresAt=Date.now()+90*86400000;
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'Payment and confirmation without verification are not enough');
 booking.idVerifyStatus='verified';booking.verificationProvider='didit';booking.idVerificationSource='didit';booking.idVerifiedAt=Date.now();booking.verificationChecks={identity:'approved',selfie:'approved',address:'approved'};
 booking.paidConfirmedAt=undefined;
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'A fully verified confirmed booking still hides handover details until payment is confirmed');
 booking.paidConfirmedAt=Date.now();booking.status='pending_verification';
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'A paid, verified booking still hides handover details until its status is confirmed or active');
 booking.status='confirmed';booking.verificationChecks.address='needs_review';
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'A Didit check that needs review keeps the handover address and phone private');
 booking.verificationChecks.address='approved';
 booking.idVerifyStatus='verified';booking.verificationProvider='didit';booking.idVerificationSource='didit';booking.idVerifiedAt=Date.now()-100*86400000;booking.verificationExpiresAt=Date.now()-10*86400000;booking.verificationChecks={identity:'approved',selfie:'approved',address:'approved'};
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'A not-yet-handed-over booking hides pickup details when its approval has expired');
 booking.status='active';assert.notEqual((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'An already handed-over rental retains its booking-level approval after expiry');booking.status='confirmed';
 booking.idVerificationSource=undefined;
 assert.equal((await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails,null,'A verified status without booking-level Didit provenance does not expose handover details');
 booking.idVerificationSource='didit';
 booking.idVerifiedAt=Date.now();booking.verificationExpiresAt=Date.now()+90*86400000;
 const handover=(await chat.getConversation.handler(ctx,{token:'qa-renter',bookingId:booking._id})).handoverDetails;
 assert.equal(handover.phone,LEO_SUPPORT_PHONE);assert.equal(handover.pickupAddress,TRAFALGAR_PICKUP_ADDRESS);assert.equal(handover.returnAddress,TRAFALGAR_PICKUP_ADDRESS);assert.equal(handover.pickupInstructions,TRAFALGAR_PICKUP_INSTRUCTIONS,'Paid, confirmed rentals with a booking-level Didit pass expose the agreed collection point and instructions');
 assert.equal(await operations.details.handler(ctx,{token:'foreign',bookingId:booking._id}),null);
 const handoverMessage=put('messages',{accountId:account._id,bookingId:booking._id,sender:'renter',text:'Please change the return time'});
 const openHandoverRequest=put('rental_change_requests',{requestId:'renter-handover-guard-001',accountId:account._id,bookingId:booking._id,kind:'handover',detail:'Please move the return to 19:00',messageId:handoverMessage._id,createdAt:Date.now(),requestedHandover:{lineIndexes:[0],kind:'return',time:'19:00'},requestedSnapshot:'fixture-snapshot',status:'pending'});
 const bookingBeforeDirectTimeGuards=JSON.stringify(booking);
 const directTimeChanges=[
  ['legacy pickup-time mutation',()=>operations.changePickupTime.handler(ctx,{token:'qa-owner',bookingId:booking._id,requestId:'fixture-legacy-direct-time-001',lineIndex:0,pickupTime:'11:00',expectedSnapshot:'fixture-snapshot',reason:'Legacy direct change test'})],
  ['direct pickup/return-time mutation',()=>operations.changeHandoverTimes.handler(ctx,{token:'qa-owner',bookingId:booking._id,requestId:'fixture-direct-handover-time-001',lineIndexes:[0],kind:'return',time:'20:00',expectedSnapshot:'fixture-snapshot',reason:'Direct change test'})],
 ];
 for(const state of [
  {status:'pending'},
  {status:'approved'},
  {status:'approved',execution:{operation:'handover',operationKey:'fixture-key',status:'processing',startedAt:Date.now()}},
 ]){
  await db.patch(openHandoverRequest._id,state);
  for(const [label,attempt] of directTimeChanges)await assert.rejects(attempt(),/A renter request is still awaiting a decision or completion/,`${label} must wait while a handover request is ${state.status}${state.execution?' processing':''}`);
 }
 assert.equal(JSON.stringify(booking),bookingBeforeDirectTimeGuards,'Blocked direct time changes leave the booking unchanged');
 console.log('PASS handover gates across renter chat and account APIs, private delivery address, manual/Didit verification, admin chat authorization, ownership, per-item clocks, quantity grouping and immutable charges. No live writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
