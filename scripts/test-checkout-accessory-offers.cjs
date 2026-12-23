const assert=require('node:assert/strict');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
setMock('./lib/shared_stock_sync',{hasFreshSharedStock:async ctx=>ctx.stockFresh!==false});
class RentalInventoryUnavailableError extends Error {}
setMock('./lib/rentalInventory',{RentalInventoryUnavailableError,assertRentalInventory:async(ctx,lines)=>{
  const candidate=lines.at(-1);
  if(ctx.badCandidateStock && candidate.listingId!==ctx.baseListing)throw Error('stock read failed');
  if(ctx.unavailable?.has(String(candidate.listingId)) || ctx.unavailableWindow?.listingId===String(candidate.listingId) && ctx.unavailableWindow.start===candidate.start)throw new RentalInventoryUnavailableError('unavailable');
}});
const policy=load('shared/checkoutAccessoryOffer.ts');
const allocation=load('shared/checkoutAccessoryAllocation.ts');
const catalog=load('convex/catalog.ts');
const pricing=load('convex/lib/rentalPrice.ts');
const recommendations=load('convex/liveRecommendations.ts');

const start=Date.UTC(2027,0,1), end=Date.UTC(2027,0,1);
const camera=put('listings',{active:true,title:'Sony FX3 camera body',itemType:'camera-body',category:'Cameras',pricing:{daily:200},depositAmount:50,
  components:[{inventoryUnitId:'unit-camera',qty:1}],stockMappingStatus:'complete',inventoryFacts:{owned:true,reviewRequired:false},sourceImages:['https://images.example.test/fx3.jpg']});
const addon=(title,price,demandScore=0,type='accessory')=>{
  const unitId=`unit-${title}`, sku=`sku-${title}`;
  put('inventory_units',{_id:unitId,sku,name:title,active:true,checkoutAccessoryReview:{kind:'accessory',sku,name:title,reviewedAt:Date.now()-1000,reviewedBy:'fixture-admin',reason:'Physical accessory reviewed'}});
  return put('listings',{active:true,title,itemType:type,category:'Accessories',pricing:{daily:price},depositAmount:0,
    components:[{inventoryUnitId:unitId,qty:1}],stockMappingStatus:'complete',inventoryFacts:{owned:true,reviewRequired:false},sourceImages:[`https://images.example.test/${encodeURIComponent(title)}.jpg`],demandScore});
};
const addOns=[addon('SmallRig FX3 camera cage',40,5),addon('FX3 camera monitor mount',35,4),addon('FX3 camera side handle',30,3),addon('FX3 camera top handle',25,2),addon('FX3 camera cable clamp',22,1),addon('FX3 camera battery',20,0,'battery')];
const namedAccessory=addon('Universal camera cage',28,100);
const unverifiedAccessory=addon('Universal body mount',27,90);
const unrelatedAccessory=addon('Universal lens pouch',26,80);
const light50=addon('Aputure 60D light',50,0,'light');
const marketingLight150=addon('Aputure 600D light',150,0,'light');
const light150=addon('Nanlite Forza 300 light',150,0,'light');
put('listings',{active:true,title:'Sony FX3 camera and RS3 gimbal package',itemType:'camera-body',category:'Packages',pricing:{daily:250},depositAmount:100,
  components:[{inventoryUnitId:'unit-camera',qty:1},{inventoryUnitId:`unit-${namedAccessory.title}`,qty:1}],stockMappingStatus:'complete',
  inventoryFacts:{owned:true,reviewRequired:false},rentalContents:{included:['DJI RS3 Pro gimbal']}});
put('listings',{active:true,title:'Unverified Sony FX3 and gimbal package',itemType:'camera-body',category:'Packages',pricing:{daily:250},depositAmount:100,
  components:[{inventoryUnitId:'unit-camera',qty:1},{inventoryUnitId:`unit-${unverifiedAccessory.title}`,qty:1}],stockMappingStatus:'complete',
  inventoryFacts:{owned:true,reviewRequired:true},rentalContents:{included:['DJI RS3 Pro gimbal']}});
const lens=put('listings',{active:true,title:'Sony 24-70mm G Master lens',itemType:'lens',category:'Lenses',pricing:{daily:100},depositAmount:50,
  components:[{inventoryUnitId:'unit-lens',qty:1}],stockMappingStatus:'complete',inventoryFacts:{owned:true,reviewRequired:false}});
const basket=[{listingId:camera._id,start,end,pickupTime:'09:00',returnTime:'18:00'}];

assert.equal(policy.checkoutAccessoryPercent(149.99),null);
assert.equal(policy.checkoutAccessoryPercent(150),30);
assert.equal(policy.checkoutAccessoryPercent(150 - 2.842170943040401e-14),30,'The threshold uses rounded pence for the entire pricing flow');
assert.equal(policy.checkoutAccessoryPercent(249.99),30);
assert.equal(policy.checkoutAccessoryPercent(250),40);
assert.equal(policy.checkoutAccessoryPercent(349.99),40);
assert.equal(policy.checkoutAccessoryPercent(350),50);
assert.equal(policy.checkoutAccessoryPercent(400),50);
assert.equal(policy.checkoutAccessoryPercent(900),50);
assert.throws(()=>policy.checkoutAccessoryTotals(40,35),/invalid checkout accessory offer/i);
assert.deepEqual(policy.checkoutAccessoryTotals(.01,30),{originalTotal:.01,saving:0,total:.01});
assert.deepEqual(policy.checkoutAccessoryTotals(.35,30),{originalTotal:.35,saving:.11,total:.24},'A half-penny saving rounds up once');
assert.equal(policy.isCheckoutAccessory({itemType:'camera-body'}),false);
assert.equal(policy.isCheckoutAccessory({itemType:'lens'}),false);
assert.equal(policy.isCheckoutAccessory({itemType:'battery'}),false);
assert.equal(policy.isCheckoutAccessory({itemType:'accessory'}),true);
for (const itemType of ['gimbal','tripod','slider','nd-filter']) assert.equal(policy.isCheckoutAccessory({itemType}),true,`${itemType} is an eligible accessory type`);
assert.equal(policy.isCheckoutAccessory({itemType:'accessory',catalogItemType:null}),false,'a derived fallback must not make an unknown catalogue listing an offerable accessory');
assert.equal(policy.checkoutAccessoryCompatible({title:'SmallRig FX3 camera cage',itemType:'accessory'},[{title:'Sony FX3 camera body',itemType:'camera-body'}]),true);
assert.equal(policy.checkoutAccessoryCompatible({title:'Canon C70 cage',itemType:'accessory'},[{title:'Sony FX3 camera body',itemType:'camera-body'}]),false);
assert.equal(policy.checkoutAccessoryCompatible({title:'Universal camera cage',itemType:'accessory'},[{title:'Sony FX3 camera body',itemType:'camera-body'}]),false,'name-only generic accessories need verified physical pairing evidence');
assert.equal(policy.checkoutAccessoryCompatible({title:'Universal lens pouch',itemType:'accessory',components:unrelatedAccessory.components},[{title:lens.title,itemType:'lens',components:lens.components}],[]),false,'model-less lens titles do not match every generic accessory');
const kitTarget={title:'Sony FX3 camera body',itemType:'camera-body',components:[{inventoryUnitId:'cam',qty:1}]};
const kitAccessory={title:'Universal camera cage',itemType:'accessory',components:[{inventoryUnitId:'cage',qty:1},{inventoryUnitId:'cage',qty:1}]};
const kitEvidence=[{components:[{inventoryUnitId:'cam',qty:1},{inventoryUnitId:'cage',qty:1}]}];
assert.equal(policy.checkoutAccessoryCompatible(kitAccessory,[kitTarget],kitEvidence),false,'repeated component requirements must be summed before accepting a kit pairing');
assert.equal(policy.checkoutAccessoryCompatible(kitAccessory,[kitTarget],[{components:[{inventoryUnitId:'cam',qty:1},{inventoryUnitId:'cage',qty:1},{inventoryUnitId:'cage',qty:1}]}]),true,'split kit component quantities can satisfy the full requirement');
assert.equal(policy.checkoutAccessoryCompatible({...kitAccessory,components:[{inventoryUnitId:'cam',qty:1}]},[kitTarget],kitEvidence),false,'one physical component cannot satisfy both listings');
const originalLens={title:'Sony FE 24-70mm GM original lens',itemType:'lens'};
assert.equal(policy.checkoutAccessoryCompatible({title:'82mm variable ND filter',itemType:'nd-filter',specs:{filterThreadMm:82}},[originalLens]),true,'a measured ND filter matches an evidenced lens thread');
assert.equal(policy.checkoutAccessoryCompatible({title:'77mm variable ND filter',itemType:'nd-filter',specs:{filterThreadMm:77}},[originalLens]),false,'an incompatible filter thread never qualifies');
assert.equal(policy.checkoutAccessoryCompatible({title:'Sony FE 24-70mm GM original lens pouch',itemType:'accessory'},[originalLens]),false,'a lens alone qualifies only for an ND filter, not a matching-name pouch');

const split=allocation.checkoutAccessoryLineAllocation([200,28],[1],[0],20,10,180);
assert.equal(split[1].discount,0,'ordinary promo/member/Encore saving must never allocate to an accessory offer');
assert.ok(split[1].accountCredit>0,'wallet credit remains tender and can pay an accessory line after base gear');
assert.equal(Math.round(split.reduce((sum,line)=>sum+line.card,0)*100),Math.round((200+28-20-10-180)*100),'funding allocations conserve the checkout total');

const {calculateRentalPrice}=pricing;
const ctx={db,stockFresh:true,scheduler:{runAfter:async()=>{}},runQuery:async(ref,args)=>{
  if(ref==='catalog.repriceLines')return catalog.repriceLines.handler({db},args);
  if(ref==='catalog.compatibilityKits')return catalog.compatibilityKits.handler({db},args);
  if(ref==='availability.forCart')return Object.fromEntries(args.items.map(line=>[String(line.listingId),{ok:ctx.accessoryUnavailable!==String(line.listingId)}]));
  if(ref==='availability.forCartLines')return {lines:args.items.map(line=>({ok:ctx.accessoryUnavailable!==String(line.listingId)}))};
  if(ref==='accounts._byEmail'||ref==='accounts._byToken')return null;
  if(ref==='promo.validate')return {valid:true,discount:20,code:'PROMO'};
  if(ref==='bookings.availableCheckoutCredit')return 0;
  throw Error(`unexpected query ${ref}`);
},runAction:async()=>{throw Error('unexpected action');}};
const priceInput={items:[
  {listingId:camera._id,title:'client camera title',start,end,pickupTime:'09:00',returnTime:'18:00',qty:1,total:0,deposit:0},
  {listingId:addOns[0]._id,title:'forged accessory price',start,end,pickupTime:'09:00',returnTime:'18:00',qty:1,total:0,deposit:0,offerType:policy.CHECKOUT_ACCESSORY_OFFER},
],customer:{email:'renter@example.test'},fulfilment:'pickup',promoCode:'PROMO'};
(async()=>{
  const verifiedEvidence=await catalog.compatibilityKits.handler({db},{});
  assert.equal(policy.checkoutAccessoryCompatible(namedAccessory,[{...camera,itemType:'camera-body'}],verifiedEvidence),true,'exact shared physical components inside an owner-confirmed kit support named accessories without model text');
  assert.equal(policy.checkoutAccessoryCompatible(unverifiedAccessory,[{...camera,itemType:'camera-body'}],verifiedEvidence),false,'unverified kit mappings cannot establish accessory compatibility');
  assert.equal(policy.checkoutAccessoryCompatible(unrelatedAccessory,[{...camera,itemType:'camera-body'}],verifiedEvidence),false,'unrelated accessory components cannot match through another kit');
  assert.equal(policy.checkoutAccessoryCompatible({title:'Sony 24-70mm lens adapter',itemType:'accessory',components:[{inventoryUnitId:'unit-lens',qty:1}]},[{title:lens.title,itemType:'lens',components:lens.components}],verifiedEvidence),false,'unverified lens title overlap cannot replace a model identity or kit pairing');
  const priced=await calculateRentalPrice(ctx,priceInput);
  assert.equal(priced.items[0].total,200,'client-supplied gear total is ignored');
  assert.equal(priced.items[1].accessoryOffer.percent,30,'server uses the 30% tier for a £200 eligible basket');
  assert.equal(priced.items[1].accessoryOffer.saving,12);
  assert.equal(priced.items[1].total,28,'server recomputes accessory price from catalogue rate');
  assert.equal(priced.totalReduction,20,'promo applies only to regular basket gear');
  assert.equal(priced.subtotal,228,'checkout subtotal contains net accessory price exactly once');
  assert.equal(priced.totalBeforeCredit,208,'checkout total applies promo to base gear without double-counting accessory saving');
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[1]]}),/accessor|basket|offer/i,'an accessory offer cannot be repriced as a standalone basket');
  const editedAccessory=await calculateRentalPrice(ctx,{...priceInput,items:priceInput.items.map(line=>({...line,end:end+86400000,pickupTime:undefined,returnTime:undefined,total:0}))});
  assert.equal(editedAccessory.items[1].accessoryOffer.percent,50,'aligned date edits recalculate the discount from the new whole-basket value');
  assert(editedAccessory.items[1].total>0,'the server recalculates the edited accessory from catalogue rates rather than trusting the client total');
  const account = put('accounts',{email:'restored-offer@example.invalid'});
  const kitPlanning = load('convex/lib/kitPlanning.ts');
  setMock('./lib/kitPlanning',{...kitPlanning,requireAccount:async()=>account});
  const {resume} = load('convex/checkoutRecovery.ts');
  const recovery = put('checkout_recoveries',{accountId:account._id,state:'waiting',expiresAt:Date.now()+60000,lines:priceInput.items.map(({listingId,start,end,pickupTime,returnTime,qty,offerType})=>({listingId,start,end,pickupTime,returnTime,qty,...(offerType?{offerType}:{})}))});
  const restored = await resume.handler({db},{token:'fixture',id:recovery._id});
  const restoredItems = restored.cartLines.map(item=>({...item,start:Date.parse(item.start+'T00:00:00Z'),end:Date.parse(item.end+'T00:00:00Z')}));
  const restoredPrice = await calculateRentalPrice(ctx,{...priceInput,items:restoredItems});
  assert.equal(restoredPrice.items[1].accessoryOffer.percent,30,'Restored offer is revalidated against current catalogue and basket');
  await db.patch(camera._id,{pricing:{daily:100}});
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:restoredItems}),/150|qualif|eligible/i,'A restored offer cannot survive a reduced qualifying basket');
  await db.patch(camera._id,{pricing:{daily:200}});
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[restoredItems[0],{...restoredItems[1],listingId:camera._id}]}),/no longer qualifies/,'A forged marker on equipment never receives an accessory discount');
  const extraGear=(listing)=>({listingId:listing._id,title:listing.title,start,end,pickupTime:'09:00',returnTime:'18:00',qty:1,total:0,deposit:0});
  const pricedAt250=await calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],extraGear(light50),priceInput.items[1]]});
  assert.equal(pricedAt250.items[2].accessoryOffer.percent,40,'server applies 40% at the £250 tier before any ordinary promotion');
  await assert.rejects(
    calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],extraGear(marketingLight150),priceInput.items[1]]}),
    error=>{
      assert.equal(error?.data?.code,'CHECKOUT_LISTING_UNAVAILABLE');
      assert.deepEqual(error.data.lineIndices,[1]);
      return true;
    },
    'marketing-only equipment cannot be booked to reach an accessory discount tier',
  );
  const pricedAt350=await calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],extraGear(light150),priceInput.items[1]]});
  assert.equal(pricedAt350.items[2].accessoryOffer.percent,50,'server applies 50% at the £350 tier before any ordinary promotion');
  const funded=allocation.checkoutAccessoryLineAllocation(priced.items.map(item=>item.total),[1],[],priced.totalReduction,priced.membershipCreditApplied,priced.creditApplied-priced.membershipCreditApplied);
  assert.equal(Math.round(funded.reduce((sum,line)=>sum+line.card,0)*100),Math.round((priced.totalDue-priced.depositAmount)*100),'checkout allocations equal the amount that Stripe charges for rental lines');
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:priceInput.items.map((item,index)=>index===1?{...item,start:Date.UTC(2027,0,2),end:Date.UTC(2027,0,2)}:item)}),error=>error?.data?.code===policy.ACCESSORY_OFFER_CHANGED&&error.data.lineIndices?.[0]===1);
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:priceInput.items.map((item,index)=>index===1?{...item,listingId:camera._id}:item)}),/no longer qualifies/);
  const unknownType = put('listings',{active:true,title:'Unknown type FX3 accessory bundle',category:'Accessories',pricing:{daily:30},depositAmount:0,
    components:[{inventoryUnitId:'unit-unknown',qty:1}],stockMappingStatus:'complete',inventoryFacts:{owned:true,reviewRequired:false},sourceImages:['https://images.example.test/unknown.jpg'],demandScore:99});
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],listingId:unknownType._id}]}),/no longer qualifies/);
  const verifiedNamedPrice=await calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],listingId:namedAccessory._id}]});
  assert.equal(verifiedNamedPrice.items[1].accessoryOffer.percent,30,'checkout applies the correct £200 basket tier to a verified physical pairing');
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],listingId:unverifiedAccessory._id}]}),error=>error?.data?.code===policy.ACCESSORY_OFFER_CHANGED&&error.data.lineIndices?.[0]===1);
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],...addOns.slice(0,4).map(item=>({listingId:item._id,title:item.title,start,end,pickupTime:'09:00',returnTime:'18:00',qty:1,total:0,deposit:0,offerType:policy.CHECKOUT_ACCESSORY_OFFER}))]}),/up to three/);
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],qty:4}]}),/Each rental line must be one item/,'a forged quantity cannot bypass the three-accessory offer limit');
  ctx.accessoryUnavailable=String(addOns[0]._id);
  await assert.rejects(calculateRentalPrice(ctx,priceInput),/no longer available/);

  const offerCtx={db,stockFresh:true,unavailable:new Set([String(addOns[0]._id),String(addOns[1]._id)])};
  const queryInput={items:[{...basket[0],offerType:undefined}]};
  const live=await recommendations.checkoutAccessoryOffers.handler(offerCtx,queryInput);
  assert.equal(live.status,'ready');
  assert.equal(live.offers.length,3,'returns at most the three best accessories confirmed available now');
  assert.ok(live.offers.every(item=>item.itemType==='accessory'&&item.availabilityStatus==='checked'&&item.heroImage?.startsWith('https://')),'only live-compatible accessory listings with real photos are offered');
  assert.equal(live.offers.some(item=>item.listingId===unknownType._id),false,'missing catalogue types are excluded even when title fallback classifies them as accessory');
  assert.equal(live.offers.some(item=>item.listingId===namedAccessory._id),true,'recommendation query uses the same confirmed-kit evidence rule as checkout');
  assert.equal(live.offers.some(item=>item.listingId===unverifiedAccessory._id||item.listingId===unrelatedAccessory._id),false,'unverified and unrelated accessories stay out of live offers');
  assert.equal(live.offers.some(item=>item.listingId===addOns[5]._id),false,'battery is not classified as the accessory-only offer');
  const exactOfferWindow={...queryInput.items[0],pickupTime:'09:30',returnTime:'17:30'};
  const exactOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[exactOfferWindow]});
  assert.equal(exactOffers.status,'ready','Valid exact-minute checkout clocks still qualify for compatible accessories');
  assert(exactOffers.offers.length && exactOffers.offers.every(offer=>offer.pickupTime==='09:30'&&offer.returnTime==='17:30'));
  const invalidClockOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[{...exactOfferWindow,pickupTime:'08:30'}]});
  assert.equal(invalidClockOffers.status,'times_needed','Clocks outside London opening hours still need correction');
  const outsideCalendar = 8640000086400000;
  assert.equal((await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[{...exactOfferWindow,start:outsideCalendar,end:outsideCalendar}]})).status,'times_needed');
  const lostCandidates=await recommendations.checkoutAccessoryOffers.handler({...offerCtx,badCandidateStock:true,baseListing:camera._id},queryInput);
  assert.deepEqual(lostCandidates,{offers:[],status:'refresh_required',percent:null},'Unreadable candidate stock offers a retry instead of announcing no eligible accessories');
  const unavailableBasket=await recommendations.checkoutAccessoryOffers.handler({...offerCtx,unavailable:new Set([camera._id])},queryInput);
  assert.deepEqual(unavailableBasket,{offers:[],status:'not_eligible',percent:null},'A basket that already fails its stock check does not show add-on offers');
  const withMarketingLine=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[...basket,extraGear(marketingLight150)]});
  assert.deepEqual(withMarketingLine,{offers:[],status:'not_eligible',percent:null},'A marketing-only basket line cannot raise the accessory tier');
  const unmapped=put('listings',{...light150,_id:'listings-accessory-unmapped',stockMappingStatus:'incomplete',components:[]});
  const withUnmappedLine=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[...basket,extraGear(unmapped)]});
  assert.deepEqual(withUnmappedLine,{offers:[],status:'refresh_required',percent:null},'Missing component evidence requests a fresh check instead of adding unknown value to the tier');
  const withRetiredAccessory=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[...basket,{...extraGear(marketingLight150),offerType:policy.CHECKOUT_ACCESSORY_OFFER}]});
  assert.deepEqual(withRetiredAccessory,{offers:[],status:'not_eligible',percent:null},'A removed or display-only item already in the accessory selection blocks new recommendations');
  const liveAt250=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[...basket,extraGear(light50)]});
  const liveAt350=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[...basket,extraGear(light150)]});
  assert.equal(liveAt250.percent,40,'recommendation tier matches authoritative checkout at £250');
  assert.equal(liveAt350.percent,50,'recommendation tier matches authoritative checkout at £350');
  const tripod=addon('FX3 camera tripod',30,200,'tripod');
  const tripodPrice=await calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],listingId:tripod._id}]});
  assert.equal(tripodPrice.items[1].accessoryOffer.percent,30,'a catalogued tripod receives the accessory tier when it matches the camera');
  const tripodOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,queryInput);
  assert.ok(tripodOffers.offers.some(item=>item.listingId===tripod._id),'the checked tripod is offered through the same eligibility rule');
  const slider=addon('FX3 camera slider',30,300,'slider');
  const sliderOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,queryInput);
  assert.ok(sliderOffers.offers.some(item=>item.listingId===slider._id),'a compatible available catalogue slider appears among the three best offers');
  const sliderPrice=await calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],listingId:slider._id}]});
  assert.equal(sliderPrice.items[1].accessoryOffer.percent,30,'checkout applies the same discount to the offered slider');
  offerCtx.unavailable.add(String(slider._id));
  assert.ok(!(await recommendations.checkoutAccessoryOffers.handler(offerCtx,queryInput)).offers.some(item=>item.listingId===slider._id),'unavailable sliders cannot be offered');
  ctx.accessoryUnavailable=String(slider._id);
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[1],listingId:slider._id}]}),/no longer available/,'checkout rechecks slider stock');
  ctx.accessoryUnavailable=undefined;
  const multiDayAccessory=addon('FX3 camera three-day stabilizer',30,2000,'gimbal');
  multiDayAccessory.minimumRentalDays=3;
  const laterStart=Date.UTC(2027,0,3), laterEnd=Date.UTC(2027,0,5);
  const longerLine={...basket[0],start:laterStart,end:laterEnd};
  const multiDayOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[basket[0],longerLine]});
  const multiDayOffer=multiDayOffers.offers.find(item=>item.listingId===multiDayAccessory._id);
  assert.ok(multiDayOffer,'a short first compatible line must not hide an eligible later rental window');
  assert.equal(multiDayOffer.start,'2027-01-03');
  assert.equal(multiDayOffer.days,3);
  const multiDayPrice=await calculateRentalPrice(ctx,{...priceInput,items:[priceInput.items[0],{...priceInput.items[0],start:laterStart,end:laterEnd},{...priceInput.items[1],listingId:multiDayAccessory._id,start:laterStart,end:laterEnd}]});
  assert.equal(multiDayPrice.items[2].total,multiDayOffer.total,'the suggested longer-window price agrees with authoritative checkout');
  const flexibleAccessory=addon('FX3 camera flexible stabilizer',31,1900,'gimbal');
  offerCtx.unavailableWindow={listingId:String(flexibleAccessory._id),start};
  const flexibleOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[basket[0],longerLine]});
  const flexibleOffer=flexibleOffers.offers.find(item=>item.listingId===flexibleAccessory._id);
  assert.ok(flexibleOffer,'an unavailable first window must not hide another available compatible window');
  assert.equal(flexibleOffer.start,'2027-01-03');
  delete offerCtx.unavailableWindow;
  const partialCamera=put('listings',{...camera,_id:'listings-a7v-partial',title:'Sony A7 V camera body',components:[{inventoryUnitId:'a7v-body',qty:1},{inventoryUnitId:'shared-part',qty:1}]});
  const fullCamera=put('listings',{...camera,_id:'listings-a7v-full',title:'Sony A7 V complete camera package',components:[{inventoryUnitId:'a7v-body',qty:1},{inventoryUnitId:'shared-part',qty:2}]});
  put('inventory_units',{_id:'shared-part',sku:'shared-part',name:'Reviewed accessory part',active:true,checkoutAccessoryReview:{kind:'accessory',sku:'shared-part',name:'Reviewed accessory part',reviewedAt:Date.now()-1000,reviewedBy:'fixture-admin',reason:'Physical accessory reviewed'}});
  const repeatedAccessory=put('listings',{...addOns[0],_id:'listings-a7v-accessory',title:'A7 V camera accessory',components:[{inventoryUnitId:'shared-part',qty:1},{inventoryUnitId:'shared-part',qty:1}],demandScore:1000});
  const partialLine={...basket[0],listingId:partialCamera._id};
  const fullLine={...basket[0],listingId:fullCamera._id};
  const offerLine={...priceInput.items[1],listingId:repeatedAccessory._id};
  const partialOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[partialLine]});
  assert.ok(partialOffers.offers.some(item=>item.listingId===repeatedAccessory._id),'discovery does not suppress an accessory when only one of its two components is included');
  const partialPrice=await calculateRentalPrice(ctx,{...priceInput,items:[{...priceInput.items[0],listingId:partialCamera._id},offerLine]});
  assert.equal(partialPrice.items[1].accessoryOffer.percent,30,'authoritative pricing agrees with discovery for a partially supplied accessory');
  const fullOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[fullLine]});
  assert.ok(!fullOffers.offers.some(item=>item.listingId===repeatedAccessory._id),'discovery suppresses a fully supplied accessory');
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[{...priceInput.items[0],listingId:fullCamera._id},offerLine]}),/no longer qualifies/,'pricing suppresses the same fully supplied accessory');
  const laterCamera={...partialLine,start:laterStart,end:laterEnd};
  const separatePeriods=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[fullLine,laterCamera]});
  const separateOffer=separatePeriods.offers.find(item=>item.listingId===repeatedAccessory._id);
  assert.ok(separateOffer,'an accessory included only in an earlier rental remains eligible for another period');
  assert.equal(separateOffer.start,'2027-01-03');
  const separatePrice=await calculateRentalPrice(ctx,{...priceInput,items:[{...priceInput.items[0],listingId:fullCamera._id},{...priceInput.items[0],listingId:partialCamera._id,start:laterStart,end:laterEnd},{...offerLine,start:laterStart,end:laterEnd}]});
  assert.equal(separatePrice.items[2].total,separateOffer.total,'pricing and discovery agree for separate rental periods');
  const earlierAccessory={...basket[0],listingId:repeatedAccessory._id};
  const repeatedOffer=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[earlierAccessory,laterCamera]});
  assert.ok(repeatedOffer.offers.some(item=>item.listingId===repeatedAccessory._id&&item.start==='2027-01-03'),'the same listing can be offered for a distinct period');
  await calculateRentalPrice(ctx,{...priceInput,items:[{...priceInput.items[0],listingId:repeatedAccessory._id},{...priceInput.items[0],listingId:partialCamera._id,start:laterStart,end:laterEnd},{...offerLine,start:laterStart,end:laterEnd}]});
  const coveringCamera={...fullLine,start:laterStart,end:laterEnd};
  const coveredOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[coveringCamera,{...partialLine,start:laterStart,end:laterStart}]});
  assert.ok(!coveredOffers.offers.some(item=>item.listingId===repeatedAccessory._id),'a kit covering the complete requested period still suppresses its included accessory');
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[{...priceInput.items[0],listingId:fullCamera._id,start:laterStart,end:laterEnd},{...priceInput.items[0],listingId:partialCamera._id,start:laterStart,end:laterStart},{...offerLine,start:laterStart,end:laterStart}]}),/no longer qualifies/,'pricing also rejects an accessory already included for the entire requested period');
  // Production-shaped risk: 954078 is classified as accessory but its reviewed
  // contents include a BMPCC camera. Even an erroneous unit review must not
  // turn that camera kit into a discounted accessory.
  const camUnit=put('inventory_units',{_id:'risk-camera',sku:'risk-camera',name:'BMPCC 6K Pro',active:true,checkoutAccessoryReview:{kind:'accessory',sku:'risk-camera',name:'BMPCC 6K Pro',reviewedAt:Date.now()-1000,reviewedBy:'fixture-admin',reason:'Mistaken review'}});
  const tripodUnit=put('inventory_units',{_id:'risk-tripod',sku:'risk-tripod',name:'SmallRig tripod',active:true,checkoutAccessoryReview:{kind:'accessory',sku:'risk-tripod',name:'SmallRig tripod',reviewedAt:Date.now()-1000,reviewedBy:'fixture-admin',reason:'Physical tripod checked'}});
  const baseBlackmagic=put('listings',{...camera,_id:'risk-base',title:'Blackmagic BMPCC6K 6K Pro Camera Sony Video Digital Mirrorless Camera SSD Tilta',components:[{inventoryUnitId:camUnit._id,qty:1}]});
  const mixedKit=put('listings',{...addOns[0],_id:'risk-mixed-kit',title:'Blackmagic BMPCC6K Pro | Nucleus Nano / 24-105mm Digital Cinema Camera SSD Video',itemType:'accessory',components:[{inventoryUnitId:camUnit._id,qty:1},{inventoryUnitId:tripodUnit._id,qty:1}],inventoryFacts:{version:1,contents:['1 × BMPCC 6K Pro','1 × Small rig tripod'],optionalContents:[],owned:true,reviewRequired:false},demandScore:100000});
  const blackmagicLine={...priceInput.items[0],listingId:baseBlackmagic._id};
  const mixedLine={...priceInput.items[1],listingId:mixedKit._id};
  assert.equal(policy.checkoutAccessoryCompatible(mixedKit,[baseBlackmagic],[]),true,'the production-shaped kit would pass the old title/type compatibility check');
  await assert.rejects(calculateRentalPrice(ctx,{...priceInput,items:[blackmagicLine,mixedLine]}),/no longer qualifies/,'forged accessory marker must not discount a camera-containing kit');
  const blackmagicOffers=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[{...basket[0],listingId:baseBlackmagic._id}]});
  assert.ok(!blackmagicOffers.offers.some(item=>String(item.listingId)===String(mixedKit._id)),'the shelf must also exclude the camera-containing kit');
  const selectedBad=await recommendations.checkoutAccessoryOffers.handler(offerCtx,{items:[{...basket[0],listingId:baseBlackmagic._id},{...basket[0],listingId:mixedKit._id,offerType:policy.CHECKOUT_ACCESSORY_OFFER}]});
  assert.equal(selectedBad.status,'not_eligible','a selected camera kit cannot leave the shelf in a ready state');
  const review=load('convex/lib/checkoutAccessoryReview.ts');
  for(const name of ['Sony FX30','Canon C70','RED Komodo','Nikon Z8','Sony 24-70mm GM lens'])
    assert.equal(review.clearlyPrimaryEquipment(name),true,`${name} is negative evidence even after mistaken review`);
  for(const name of ['Sony FX3 camera cage','24-70mm lens filter','FX3 camera tripod'])
    assert.equal(review.clearlyPrimaryEquipment(name),false,`${name} can be classified after a real physical review`);
  assert.equal(review.clearlyPrimaryEquipment('DJI RS4 gimbal + 24-70 lens'),true,'a composite is not an accessory merely because it includes a gimbal');
  offerCtx.stockFresh=false;
  const stale=await recommendations.checkoutAccessoryOffers.handler(offerCtx,queryInput);
  assert.equal(stale.status,'refresh_required');
  assert.equal(stale.offers.length,0,'stale inventory never produces an accessory offer');
  process.env.DELIVERY_PREVIEW_SECRET='p'.repeat(48);
  const {issueDeliveryPreviewProof}=load('shared/deliveryPreviewProof.ts'),checkout=load('convex/checkout.ts');
  const member={_id:'preview-member',email:'member@example.test',adminMembershipTier:'plus',firstCleanRentalCompletedAt:1};
  const previewItem=priceInput.items[0],groups=[{start,end,listingIds:[camera._id]}],pricedGroups=[{start,end,oneWayFee:10,roundTripFee:20}];
  const proof=await issueDeliveryPreviewProof(process.env.DELIVERY_PREVIEW_SECRET,{postcode:'SW1A1AA',groups,pricedGroups,isLondon:true,issuedAt:Date.now()});
  let externalCalls=0;const previewCtx={...ctx,runQuery:async(ref,args)=>ref==='accounts._byToken'?member:ctx.runQuery(ref,args),runMutation:async(ref)=>{assert.equal(ref,'delivery.allowBenefitPreview');return true},runAction:async()=>{externalCalls++;throw Error('unexpected provider call')}};
  const previewInput={items:[previewItem],token:'member-token',customerEmail:member.email,fulfilment:'delivery',deliveryPostcode:'SW1A 1AA',previewProof:proof};
  const benefitPreview=await checkout.deliveryBenefitPreview.handler(previewCtx,previewInput);assert.deepEqual(benefitPreview,{oneWay:9,roundTrip:18},'preview uses the authoritative paid member delivery benefit');assert.equal(externalCalls,0,'signed preview never repeats the provider lookup');
  const finalCtx={...previewCtx,runAction:async(_ref,args)=>{externalCalls++;const fee=args.deliveryLegs==='one_way'?10:20;return {ok:true,fee,isLondon:true,groups:[{...pricedGroups[0],fee,oneWay:10,vehicle:'car',vehicleLabel:'car',km:1,load:1}]}}};
  const finalPrice=await calculateRentalPrice(finalCtx,{items:[previewItem],token:'member-token',customer:{email:member.email},fulfilment:'delivery',address:'1 Example Street SW1A 1AA',deliveryPostcode:'SW1A 1AA',deliveryLegs:'one_way'});assert.equal(finalPrice.deliveryFee,benefitPreview.oneWay,'preview matches independently re-quoted checkout pricing');assert.equal(externalCalls,1,'final pricing still calls delivery provider');
  await assert.rejects(()=>checkout.deliveryBenefitPreview.handler(previewCtx,{...previewInput,deliveryPostcode:'SW1A 2AA'}),/expired/i,'proof cannot be reused for a changed postcode');
  await assert.rejects(()=>checkout.deliveryBenefitPreview.handler(previewCtx,{...previewInput,previewProof:proof.slice(0,-1)+'!'}),/expired/i,'forged preview proof is rejected');
  let memberReads=0;const changingCtx={...previewCtx,runQuery:async(ref,args)=>ref==='accounts._byToken'?(++memberReads>=3?{...member,adminMembershipTier:'pro'}:member):previewCtx.runQuery(ref,args)};await assert.rejects(()=>checkout.deliveryBenefitPreview.handler(changingCtx,previewInput),/Membership changed/,'a membership change between pricing both legs discards the preview');
  console.log('Checkout accessory offers: ladder, compatibility, fresh stock, three-item cap, anti-tampering, non-stacking and allocation regressions passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});
