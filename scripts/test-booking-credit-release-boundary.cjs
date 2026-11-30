const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
const funding=h.load('convex/lib/rentalCreditFunding.ts');
const bookings=h.load('convex/bookings.ts');
const ctx={db:h.db,scheduler:{runAfter:async()=>{}}};

(async()=>{
  for(const [type,table] of [['addition','rental_additions'],['extension','booking_change_requests'],['delivery','rental_delivery_quotes'],['swap','rental_item_swaps']]){
    const account=h.put('accounts',{email:`${type}@example.invalid`});
    const booking=h.put('bookings',{accountId:account._id,status:'confirmed',guestEmail:account.email,lineItems:[],currency:'GBP',total:0,depositAmount:0});
    const operation=h.put(table,{bookingId:booking._id,...(type==='addition'?{customerAccountId:account._id}:{accountId:account._id}),...(type==='extension'?{type:'extend',status:'pending',useAccountCredit:true}:{creditOptIn:true}),creditAppliedPence:500});
    const source=h.put('credits',{accountId:account._id,amount:5,remaining:5,kind:'refund',currency:'GBP',status:'active',createdAt:Date.now(),expiresAt:Date.now()+86400000});
    const reservation=h.put('rental_credit_reservations',{bookingId:booking._id,accountId:account._id,operationType:type,operationId:String(operation._id),state:'reserved',amountPence:500,allocations:[{creditId:source._id,amountPence:500,kind:'refund'}],createdAt:Date.now(),updatedAt:Date.now()});
    operation.creditReservationId=reservation._id;
    await funding.assertRentalCreditReservationOwner(ctx,reservation);
    const original=operation.creditReservationId;operation.creditReservationId='wrong-reservation';
    await assert.rejects(funding.assertRentalCreditReservationOwner(ctx,reservation),/no longer matches/);
    if(type==='extension'){
      await assert.rejects(bookings.markReturnedStatus.handler(ctx,{bookingId:booking._id}),/no longer matches/);
      assert.equal(booking.status,'confirmed');assert.equal(reservation.state,'reserved');
    }
    await assert.rejects(bookings._finalizeCancellation.handler(ctx,{bookingId:booking._id,accountId:account._id,mode:'none',refundAmount:0,creditAmount:0,currency:'GBP'}),/no longer matches/);
    assert.equal(booking.status,'confirmed');assert.equal(reservation.state,'reserved');
    operation.creditReservationId=original;
    const savedBooking=operation.bookingId;operation.bookingId='another-booking';
    await assert.rejects(funding.assertRentalCreditReservationOwner(ctx,reservation),/no longer matches/);
    operation.bookingId=savedBooking;
    await bookings._finalizeCancellation.handler(ctx,{bookingId:booking._id,accountId:account._id,mode:'none',refundAmount:0,creditAmount:0,currency:'GBP'});
    assert.equal(reservation.state,'released');assert.equal(booking.status,'cancelled');
  }
  const renter=h.put('accounts',{email:'cancel-renter@example.invalid'}),foreign=h.put('accounts',{email:'foreign@example.invalid'});
  const rental=h.put('bookings',{accountId:renter._id,status:'confirmed',guestEmail:renter.email,lineItems:[],currency:'GBP',total:10,depositAmount:0});
  const operation=h.put('rental_additions',{bookingId:rental._id,customerAccountId:foreign._id,creditOptIn:true,creditAppliedPence:1000});
  const source=h.put('credits',{accountId:foreign._id,amount:10,remaining:0,kind:'earned',currency:'GBP',status:'spent',createdAt:Date.now(),expiresAt:Date.now()+86400000});
  const consumed=h.put('rental_credit_reservations',{bookingId:rental._id,accountId:foreign._id,operationType:'addition',operationId:String(operation._id),state:'consumed',amountPence:1000,allocations:[{creditId:source._id,amountPence:1000,kind:'earned'}],createdAt:Date.now(),updatedAt:Date.now()});
  operation.creditReservationId=consumed._id;
  const cancel={bookingId:rental._id,accountId:renter._id,mode:'refund',refundAmount:0,creditAmount:10,currency:'GBP'};
  await assert.rejects(bookings._finalizeCancellation.handler(ctx,cancel),/another account/,'a matching foreign operation cannot divert the cancelling renter’s credit');
  assert.equal(rental.status,'confirmed');assert.equal(consumed.state,'consumed');assert.equal(source.remaining,0);
  operation.creditReservationId='wrong-reservation';
  await assert.rejects(bookings._finalizeCancellation.handler(ctx,cancel),/no longer matches/,'mismatched consumed reservation is rejected before accounting');
  assert.equal(rental.status,'confirmed');assert.equal(consumed.state,'consumed');
  console.log('PASS booking return and cancellation credit releases enforce operation identity across all four operation types.');
})().catch(error=>{console.error(error);process.exitCode=1;});
