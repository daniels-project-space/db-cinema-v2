const assert=require('node:assert/strict');
const {load}=require('./lib/rentalTestHarness.cjs');
const {mapBookingForSync}=load('convex/rmv2_sync.ts');
const {stockWindow}=load('convex/lib/stockWindows.ts');
const day=d=>Date.parse(d+'T00:00:00Z');
const unit={_id:'unit',rmv2ItemId:'master',name:'Camera',hyggloProductId:1};
const base={_id:'booking',_creationTime:1,status:'confirmed',pickupTime:'09:00',returnTime:'22:00'};
const project=(lines,rows)=>mapBookingForSync({...base,lineItems:lines},new Map(),new Map([['unit',unit]]),new Map(),rows).physicalReservations;
function row(line,precise=true,marked=true){const w=stockWindow(line,precise);return {_id:'reservation',inventoryUnitId:'unit',listingId:line.listingId,source:'site',status:'confirmed',qty:1,start:w.start,end:w.end-(marked?0:3600000),endExclusive:true,...(marked?{turnaroundBufferMinutes:60}:{})};}
for(const date of ['2027-07-06','2027-03-28','2027-10-31']){
 const line={listingId:'lens',title:'Lens',qty:1,start:day(date),end:day(date),pickupTime:'10:00',returnTime:'17:00'};
 const allocation=row(line);const out=project([line],[allocation])[0];
 assert.equal(out.pickupTime,'10:00');assert.equal(out.returnTime,'17:00');assert.equal(out.pickupDate,date);assert.equal(out.returnDate,date);assert.equal(out.end,allocation.end);assert.equal(out.turnaroundBufferMinutes,60);
 const old=project([line],[row(line,true,false)])[0];assert.equal(old.end,allocation.end);assert.equal(old.returnTime,'17:00');
 const conservative=project([line],[row(line,false)])[0];assert.equal(conservative.returnDate,date);assert.equal(conservative.returnTime,'17:00');
}
const midnight={listingId:'camera',title:'Camera',qty:1,start:day('2027-07-06'),end:day('2027-07-07'),pickupTime:'19:00',returnTime:'00:00'};
const other={...midnight,listingId:'lens',pickupTime:'20:00',returnTime:'01:00'};
const outs=project([midnight,other],[row(midnight),row(other)]);
assert.deepEqual(outs.map(x=>[x.pickupTime,x.returnTime,x.returnDate]),[['19:00','00:00','2027-07-07'],['20:00','01:00','2027-07-07']]);
const unknown={...midnight,pickupTime:null,returnTime:null};
const u=project([unknown],[row(unknown)])[0];assert.equal(u.pickupTime,null);assert.equal(u.returnTime,null);assert.equal(u.returnDate,'2027-07-07');
const ambiguous=project([midnight,{...midnight,pickupTime:'20:00'}],[row(midnight,false)])[0];assert.equal(ambiguous.pickupTime,null);assert.equal(ambiguous.returnTime,null);assert(!('returnDate' in ambiguous));
const altered={...row(midnight),end:row(midnight).end+1};const unmatched=project([midnight],[altered])[0];assert.equal(unmatched.returnTime,null);assert(!('returnDate' in unmatched));
const legacy={...row(midnight),start:midnight.start,end:midnight.end,endExclusive:undefined,turnaroundBufferMinutes:undefined};assert.equal(project([midnight],[legacy])[0].returnTime,'00:00');
const cameraListing={_id:'camera-listing',reviewedImageUrls:['/catalog/camera.jpg']};
const lensListing={_id:'lens-listing',reviewedImageUrls:['/catalog/lens.jpg']};
const websiteLines=[
 {listingId:cameraListing._id,title:'Sony FX3 camera',qty:1,start:day('2027-07-06'),end:day('2027-07-07')},
 {listingId:lensListing._id,title:'24–70mm lens',qty:2,start:day('2027-07-06'),end:day('2027-07-07')},
 {listingId:cameraListing._id,title:'Sony FX3 camera',qty:1,start:day('2027-07-08'),end:day('2027-07-09')},
];
const websiteProjection=mapBookingForSync({...base,lineItems:websiteLines},new Map([[cameraListing._id,cameraListing],[lensListing._id,lensListing]]),new Map(),new Map()).lineItems;
assert.equal(websiteProjection.length,3,'The RM rental payload keeps every booking line, including a listing repeated for a separate period');
assert.deepEqual(websiteProjection.map(item=>item.title),['Sony FX3 camera','24–70mm lens','Sony FX3 camera']);
assert.deepEqual(websiteProjection.map(item=>item.imageUrl),[
 'https://dbcinemarentals.com/catalog/camera.jpg',
 'https://dbcinemarentals.com/catalog/lens.jpg',
 'https://dbcinemarentals.com/catalog/camera.jpg',
]);
const at = Date.parse("2026-09-10T23:15:00Z");
const closed = { ...base, status: "returned", returnedAt: at + 3600000, actualReturnedAt: at, returnDecision: { actualReturnedAt: at } };
const returnProof = (booking) => mapBookingForSync(booking, new Map(), new Map(), new Map()).returnReceipt;
assert.deepEqual(returnProof(closed), { version: 1, at, source: "actual" });
assert.deepEqual(returnProof({ ...closed, returnDecision: { ...closed.returnDecision, returnTimeEstimate: { source: "scheduled_return", scheduledAt: at } } }),
  { version: 1, at, source: "scheduled_estimate" });
for (const incomplete of [
  { ...closed, status: "active" }, { ...closed, actualReturnedAt: undefined }, { ...closed, returnDecision: undefined },
  { ...closed, returnDecision: { actualReturnedAt: at + 1 } }, { ...closed, pickedUpAt: at + 1 },
  { ...closed, returnDecision: { actualReturnedAt: at, returnTimeEstimate: { source: "scheduled_return", scheduledAt: at + 1 } } },
]) assert.equal(returnProof(incomplete), undefined);
console.log('PASS actual RM booking exporter: exact stock rows, every rental line with its listing image, BST/DST clocks, null preservation and ambiguous/unmatched fail-closed evidence. No provider writes.');
