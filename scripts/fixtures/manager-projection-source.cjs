const {load,db,put}=require('../lib/rentalTestHarness.cjs');
const {forRmv2SyncOne}=load('convex/rmv2_sync.ts');
(async()=>{
 const start=Date.UTC(2035,0,1), later=Date.UTC(2035,0,4), day=86400000;
 const camera=put('inventory_units',{name:'Camera',sku:'camera',rmv2ItemId:'items:1'});
 const lens=put('inventory_units',{name:'Lens',sku:'lens',rmv2ItemId:'items:2'});
 const listing=put('listings',{title:'Shared kit',reviewedImageUrls:['/kit.jpg'],components:[{inventoryUnitId:camera._id,qty:1},{inventoryUnitId:lens._id,qty:1}]});
 const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
 const lines=ids.map((lineInstanceId,index)=>({listingId:listing._id,lineInstanceId,title:'Shared kit',qty:1,start:index?later:start,end:(index?later:start)+day,pickupTime:'09:00',returnTime:'12:00'}));
 const booking=put('bookings',{guestName:'Synthetic renter',status:'confirmed',rmv2Revision:1,fulfilment:'pickup',subtotal:100,discount:0,deliveryFee:0,depositAmount:0,total:100,currency:'GBP',lineItems:lines});
 for(const line of lines)for(const unit of [camera,lens])put('reservations',{bookingId:booking._id,listingId:listing._id,lineInstanceId:line.lineInstanceId,inventoryUnitId:unit._id,source:'site',status:'confirmed',qty:1,start:line.start,end:line.end});
 put('reservations',{bookingId:booking._id,listingId:listing._id,inventoryUnitId:lens._id,source:'site',status:'confirmed',qty:1,start:later,end:later+day});
 const projection=await forRmv2SyncOne.handler({db},{bookingId:booking._id});
 process.stdout.write(JSON.stringify(projection));
})().catch(error=>{console.error(error);process.exitCode=1});
