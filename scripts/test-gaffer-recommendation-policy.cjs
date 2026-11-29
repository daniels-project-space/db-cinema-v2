const assert = require('node:assert/strict');
const {load,setMock} = require('./lib/rentalTestHarness.cjs');
for (const [alias,file] of Object.entries({
 '@/lib/pricing':'src/lib/pricing.ts','@/lib/membership':'src/lib/membership.ts',
 '@/lib/dates':'src/lib/dates.ts','@/lib/mount':'src/lib/mount.ts',
 '@/lib/compat':'src/lib/compat.ts','@/lib/kitRank':'src/lib/kitRank.ts','@/lib/site':'src/lib/site.ts',
})) setMock(alias,load(file));
const cam={_id:'fx3',slug:'fx3',title:'Sony FX3 camera + 24-70mm GM lens',itemType:'camera-body',specs:{mount:'E',coverage:'ff',includesLens:true,lensFocal:'24-70',batteryType:'NP-FZ100'},pricing:{daily:90},components:[{inventoryUnitId:'body',qty:1},{inventoryUnitId:'gm',qty:1}],inventoryFacts:{contents:['Sony FX3','Sony 24–70mm GM lens']}};
const fx3Body={...cam,_id:'fx3-body',slug:'fx3-body',title:'Sony FX3 camera body',specs:{...cam.specs,includesLens:false},pricing:{daily:60},components:[{inventoryUnitId:'body',qty:1}],inventoryFacts:{owned:true,contents:['Sony FX3 camera body']}};
const gm={_id:'gm',slug:'gm',title:'Sony 24-70mm f2.8 GM lens',itemType:'lens',specs:{mount:'E',coverage:'ff',tier:'premium',lensClass:'af',lensFocal:'24-70'},pricing:{daily:30},demandScore:999,components:[{inventoryUnitId:'gm',qty:1}]};
const wide={...gm,_id:'wide',slug:'wide',title:'Sony 16-35mm f2.8 GM lens',specs:{...gm.specs,lensFocal:'16-35'},demandScore:10,components:[{inventoryUnitId:'wide',qty:1}]};
const mystery={...gm,_id:'mystery',slug:'mystery',title:'Mystery 50mm lens',specs:{coverage:'ff'},components:[{inventoryUnitId:'mystery',qty:1}]};
const rf={...cam,_id:'r5',slug:'r5',title:'Canon R5 camera body',specs:{mount:'RF',coverage:'ff'},components:[{inventoryUnitId:'r5',qty:1}]};
let rows=[cam,gm,wide],availability=1,availabilityWithBasket=1,unknownCartDemand=false,checks=[],refreshes=[],refreshFails=false,intent={},narration='',modelHandoff=false,modelResolved=false,modelSupportRequested=false,modelReply='Grounded response',modelSuggestions=[];
setMock('convex/browser',{ConvexHttpClient:class{async action(name,args){
 if(name!=='sync.refreshCartStock')throw Error('Unexpected action '+name);
 assert(args.items.length>0,'stock refresh requires concrete proposed items');refreshes.push(args);if(refreshFails)throw Error('Fixture stock refresh failed');return {};
}async query(name,args){
 if(name==='catalog.listListings')return rows;
 if(name==='catalog.byItemType')return rows.filter(r=>args.types.includes(r.itemType));
 if(name==='catalog.listingsByIds')return rows.filter(r=>args.ids.includes(r._id));
 if(name==='catalog.getListingBySlug')return rows.find(r=>r.slug===args.slug)||null;
 if(name==='catalog.compatibilityKits')return [];
 if(name==='availability.forCheckoutTimeSlots'){
  checks.push(args);return {validPairs:[{pickupTime:'10:00',returnTime:'17:00'}]};
 }
 if(name==='availability.forCart'){
  checks.push(args);return Object.fromEntries(args.items.map(item=>[item.listingId,{ok:true,available:1}]));
 }
 if(name==='availability.forListing'||name==='availability.forTimeSlots'){
  if(args.pickupTime||args.returnTime)assert(args.pickupTime&&args.returnTime,'a clocked stock check needs both pickup and return times');
  checks.push(args);return {available:args.items?.length?availabilityWithBasket:availability,unknownCartDemand};
 }
 throw Error('Unexpected query '+name);
}}});
setMock('@/lib/ai',{generateBotObject:async({prompt})=>{
 if(prompt.startsWith('You parse'))return intent;
 narration=prompt;return {reply:modelReply,suggestions:modelSuggestions,humanRequested:modelHandoff,supportRequested:modelSupportRequested,resolvedInquiry:modelResolved};
}});
process.env.OPENROUTER_API_KEY='isolated-fixture-no-provider-call';
const {handleChat}=load('src/lib/gaffer.ts');
async function chat(next,message,cart,channel){
 intent={pricePref:'any',cameraModel:'',subject:'',itemTypes:[],...next};checks=[];refreshes=[];
 return handleChat({messages:[{role:'user',content:message}],cart,channel});
}
(async()=>{
 const window={start:'2035-11-20',end:'2035-11-21'};
 let result=await chat({intent:'build_kit',itemTypes:['lens','camera'],...window},'Build a camera and lens kit for 20–21 November');
 assert.match(narration,/Offer the \[Open contact form\].*Only if the customer explicitly asks to email us/s,'catalogue answers retain conditional, approved contact actions when a handoff becomes useful');
 assert.match(narration,/Never send someone to the contact page just to avoid answering or checking/,'resolve-first guidance applies to non-support intents too');
 assert.deepEqual(result.cards.map(c=>c.item.listingId),['fx3','wide'],'actual planner reasons progressively about included glass, despite lens-first model output');
 assert(result.cards.every(c=>c.item.needsTimes&&c.item.available===true),'date-only recommendation can report stock only for a possible common time window');
 assert.equal(result.enquiry.availabilityWindow?.suggested,true,'the planner offers an available common window without choosing it for the renter');
 assert(checks.length>0,'a suggested common window is backed by real availability reads');
 assert(narration.includes('The customer has not chosen these times')&&narration.includes('do not say the gear is confirmed')&&narration.includes('or reserved'),'a possible window is never presented as a confirmed or reserved rental');
	rows=[fx3Body];
 result=await chat({intent:'availability',subject:'Sony FX3',itemTypes:['camera'],...window},'Is the Sony FX3 free 20–21 November?');
	assert.equal(result.enquiry.availabilityWindow?.suggested,true,'date-only chat can offer a real common pickup/return window');
	assert(refreshes.length>0,'date-only availability refreshes live stock before suggesting a window');
	assert.equal(result.enquiry.stockVerified,true,'a suggested window is backed by the common-basket stock check');
	assert.equal(result.cards[0].item.available,true);
	assert(narration.includes('10:00 pickup and 17:00 return'));
	assert.equal(checks.length,2);
	refreshFails=true;
	result=await chat({intent:'availability',subject:'Sony FX3',itemTypes:['camera'],...window},'Is the Sony FX3 free 20–21 November?');
	assert.notEqual(result.enquiry?.stockVerified,true,'a failed stock refresh never creates a verified availability result');
	assert.notEqual(result.enquiry?.availabilityWindow?.suggested,true,'a failed stock refresh never suggests a supposedly available window');
	refreshFails=false;
	modelSuggestions=['Book the FX3','Add XLR handle unit','Try a compatible lens'];
 result=await chat({intent:'price',subject:'Sony FX3',itemTypes:['camera'],start:'2035-11-03',end:'2035-11-03',pickupTime:'10:00',returnTime:'18:00'},'I need an FX3 camera body only for 3 November, pickup 10:00 and return 18:00.');
	assert.equal(result.enquiry.complete,true,'the requested FX3 body remains the quoted item');
	assert.deepEqual(result.suggestions,['Book the FX3'],'camera-only chat must suppress unrelated handles and lens upsells');
	modelSuggestions=[];
	result=await chat({intent:'availability',subject:'Sony FX3',itemTypes:['camera'],...window,pickupTime:'10:00',returnTime:'17:00'},'Is the Sony FX3 free 20–21 November, pickup at 10:00 and return at 17:00?');
 assert(checks.length>0);
 assert.equal(result.cards[0].item.pickupTime,'10:00');assert.equal(result.cards[0].item.returnTime,'17:00');
 assert.equal(result.cards[0].item.available,true);assert.equal(result.cards[0].item.needsTimes,false);
 const timestampPickup=new Date(Date.now()+30*24*60*60*1000).toISOString().slice(0,10);
 const timestampReturn=new Date(Date.parse(timestampPickup+'T00:00:00.000Z')+24*60*60*1000).toISOString().slice(0,10);
 result=await chat({intent:'availability',subject:'Sony FX3',itemTypes:['camera'],start:timestampPickup+'T00:00:00Z',end:timestampReturn+'T00:00:00.000Z',pickupTime:'10:00',returnTime:'17:00'},'Is the Sony FX3 free?');
 assert.equal(result.cards[0].item.start,timestampPickup);assert.equal(result.cards[0].item.end,timestampReturn);assert.equal(result.cards[0].item.available,true,'timestamp serialization must preserve a complete availability window');
 availability=0;availabilityWithBasket=0;
 result=await chat({intent:'build_kit',itemTypes:['camera','lens'],...window,pickupTime:'10:00',returnTime:'17:00'},'Build a kit for 20–21 November 10am to5pm');
 assert.equal(result.cards.length,0,'do not fall back to unavailable stock while calling it an in-stock kit');
 availability=1;availabilityWithBasket=1;rows=[cam,mystery];
 result=await chat({intent:'compatibility',subject:'Mystery 50mm lens',itemTypes:['lens'],cameraModel:'Sony FX3',...window},'Will Mystery 50mm lens fit Sony FX3?');
 assert(narration.includes('COMPATIBILITY UNCONFIRMED'));
 assert(!narration.includes('is NATIVE'));
 rows=[rf,gm];
 await chat({intent:'compatibility',subject:'EF lens',itemTypes:['lens'],cameraModel:'Canon R5',...window},'Will an EF lens work with a Canon R5?');
 assert(narration.includes('Mount rules for RF: native RF; needs a suitable adapter EF;'),'RF body must not receive Sony-only hard-coded mount advice');
 for(const type of Object.keys(load('convex/lib/taxonomy.ts').CATEGORY_OF).filter(t=>!['camera-body','lens','gimbal','nd-filter','battery'].includes(t))){
   rows=[{_id:type,slug:type,title:'Owned '+type,itemType:type,pricing:{daily:10},inventoryFacts:{owned:true},components:[{inventoryUnitId:type,qty:1}]}];
   result=await chat({intent:'build_kit',itemTypes:[type],...window,pickupTime:'10:00',returnTime:'17:00'},'Build with '+type);
   assert(result.cards.some(card=>card.item.itemType===type),'Gaffer planner supports real catalogue type '+type);
 }
 for(const [mount,coverage,name,focal,extra] of [['EF','s35','Blackmagic Pocket 6K','24-70','16-35'],['RF','ff','Canon R5','24-70','15-35'],['MFT','mft','Panasonic GH5','12-35','7-14'],['E','ff','Sony A7 V','24-70','16-35']]){
   const body={...cam,_id:'body-'+mount,slug:'body-'+mount,title:name+' with '+focal+'mm lens',specs:{mount,coverage,includesLens:true,lensFocal:focal},components:[{inventoryUnitId:'body-'+mount,qty:1},{inventoryUnitId:'kit-'+mount,qty:1}],inventoryFacts:{owned:true,contents:[focal+'mm lens']},marketingOnly:false,marketingOnlySource:'rental_manager'};
   const bundled={...gm,_id:'lens-'+mount,slug:'lens-'+mount,title:name+' '+focal+'mm lens',specs:{mount,coverage,lensFocal:focal},components:[{inventoryUnitId:'kit-'+mount,qty:1}]};
   const useful={...bundled,_id:'extra-'+mount,slug:'extra-'+mount,title:name+' '+extra+'mm lens',specs:{mount,coverage,lensFocal:extra},components:[{inventoryUnitId:'extra-'+mount,qty:1}]};
   rows=[body,bundled,useful];result=await chat({intent:'build_kit',itemTypes:['camera','lens'],...window,pickupTime:'10:00',returnTime:'17:00'},'Build a '+name+' kit');
   assert(result.cards.some(card=>card.item.listingId===useful._id),name+' gets useful additional coverage');assert(!result.cards.some(card=>card.item.listingId===bundled._id),name+' does not duplicate its included lens');
 }
 rows=[cam,{_id:'rig',slug:'rig',title:'Monitor rig',itemType:'monitor',pricing:{daily:10},components:[...cam.components,{inventoryUnitId:'monitor',qty:1}]}];availabilityWithBasket=0;
 result=await chat({intent:'build_kit',itemTypes:['monitor'],...window,pickupTime:'10:00',returnTime:'17:00'},'Add a monitor rig',[{listingId:cam._id,...window,pickupTime:'10:00',returnTime:'17:00'}]);
 assert.equal(result.cards.length,0,'initial Gaffer answer must include existing basket demand, before the UI refresh');assert(checks.some(check=>check.items?.[0]?.listingId===cam._id));
 availabilityWithBasket=1;unknownCartDemand=true;
 result=await chat({intent:'build_kit',itemTypes:['monitor'],...window,pickupTime:'10:00',returnTime:'17:00'},'Add a monitor rig',[{listingId:cam._id,...window,pickupTime:'10:00',returnTime:'17:00'}]);
 assert(!result.cards.some(card=>card.item.available===true),'Gaffer must not confirm provisional slots with unknown basket demand');
 unknownCartDemand=false;
 modelHandoff=true;
 result=await chat({intent:'other'},'Would your team please contact me directly?',undefined,'email');
 assert.equal(result.humanRequested,true,'email answers expose Gaffers structured human-request classification');
 assert(narration.includes('HUMAN REQUEST CLASSIFICATION'));
 modelHandoff=false;
 result=await chat({intent:'other'},"I don't need a human; just tell me the rental price.",undefined,'email');
 assert.equal(result.humanRequested,false,'email handoff classification does not carry a request into a negated message');
 result=await chat({intent:'other'},'Would your team please contact me directly?',undefined,'chat');
 assert.equal(Object.hasOwn(result,'humanRequested'),false,'the email-only routing signal is not exposed by the regular chat endpoint');
 modelResolved=true;result=await chat({intent:'other'},'What are the opening hours?',undefined,'chat');assert.equal(result.resolvedInquiry,true,'Only a model-classified complete and grounded reply is eligible for signed completion');assert.match(narration,/If FALSE is TRUE, ask for pickup and return dates/,'A general question must not request rental dates');
 modelReply='The studio opens at 9am. [Open contact form](https://dbcinemarentals.com/contact)';
 result=await chat({intent:'other'},'What are the opening hours?',undefined,'chat');
 assert.equal(result.reply,'The studio opens at 9am.','A resolved answer never appends an unrequested support handoff');
 result=await chat({intent:'other'},'Could you message me the price?',undefined,'chat');
 assert.equal(result.reply,'The studio opens at 9am.','A request to message information does not become a human-support handoff');
 assert(!Object.hasOwn(result,'supportActionsEligible'),'Support eligibility remains internal and is not client-controlled');
 modelReply='[Open contact form](https://dbcinemarentals.com/contact)';modelSupportRequested=true;
 result=await chat({intent:'other'},'How can I contact the team?',undefined,'chat');
 assert.match(result.reply,/\[Open contact form\]\(https:\/\/dbcinemarentals\.com\/contact\)/,'An explicit contact request retains the approved, rendered contact action');
 modelSupportRequested=false;modelReply='I cannot verify that account-specific change from the information here. [Open contact form](https://dbcinemarentals.com/contact)';modelResolved=false;
 result=await chat({intent:'other'},'Can you change my account?',undefined,'chat');
 assert.match(result.reply,/\[Open contact form\]/,'An unresolved capability boundary may offer the contact action');
 modelReply='Which pickup dates should I check? [Open contact form](https://dbcinemarentals.com/contact)';
 result=await chat({intent:'build_kit',itemTypes:['camera']},'I need a camera kit soon',undefined,'chat');
 assert.equal(result.reply,'Which pickup dates should I check?','A clarifying question stays in chat rather than diverting to support');
 modelResolved=true;modelReply='Grounded response';
 result=await chat({intent:'build_kit',itemTypes:['camera'],...window},'Build a camera kit for 20–21 November');assert.equal(result.resolvedInquiry,false,'Missing times or unconfirmed stock cannot be marked resolved');assert.match(narration,/If TRUE is TRUE, dates are known but pickup\/return times are incomplete/);
 modelHandoff=true;result=await chat({intent:'other'},'I need a human',undefined,'chat');assert.equal(result.resolvedInquiry,false,'Human-required cases cannot be marked resolved');
 console.log('PASS actual Gaffer planner/narration pipeline: progressive kit contents, timed availability gate, unavailable-stock rejection, unknown fit and camera-specific mount rules. Controlled model/catalogue transport; no provider writes.');
})().catch(error=>{console.error(error);process.exitCode=1});
