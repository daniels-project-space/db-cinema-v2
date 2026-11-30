const assert = require('node:assert/strict');
const {load, setMock} = require('./lib/rentalTestHarness.cjs');

process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
let captured, protocol = 1, bound = 0, corrupt = false, retrieved;
class FakeStripe {
  constructor() {
    this.checkout = {sessions: {
      retrieve: async id => id === 'cs_old' ? {id:'cs_old', status:'expired', payment_status:'unpaid'} : retrieved,
      create: async params => {
        captured = params;
        return {id:'cs_test_new', url:'https://checkout.stripe.com/c/pay/cs_test_new', status:'open', payment_status:'unpaid', mode:params.mode, currency:'gbp', amount_total:params.line_items[0].price_data.unit_amount + 1900, metadata:corrupt ? {...params.metadata,bookingId:'foreign'} : params.metadata};
      },
    }};
  }
}
setMock('stripe', {default:FakeStripe});
const {start} = load('convex/rentalAdditions.ts');
const booking = {_id:'bookings-fixture', status:'pending_payment', guestEmail:'test@example.invalid'};
const addition = {_id:'rental_additions-fixture', bookingId:booking._id, listingId:'listings-fixture', requestId:'request-1', reason:'Add lens', qty:1, complimentary:false, draftReplacement:true, baseSessionId:'cs_old', baseTotal:60, lineTotal:30, securityCharge:25, membershipFee:19, membershipCheckoutId:'membership-1', membershipSessionParams:JSON.stringify({mode:'subscription',customer:'cus_member',line_items:[{price_data:{unit_amount:6000,currency:'gbp'},quantity:1},{price:'price_plus',quantity:1}],metadata:{membershipFeePence:'1900'}}), createdAt:Date.now(), title:'Lens', holdTotal:100};
const ctx = {
  runQuery: async ref => ref === 'rentalAdditionState.existing' ? addition : ref === 'rentalAdditionState.context' ? {addition,booking} : null,
  runMutation: async ref => { if (ref === 'rentalAdditionState.markSessionCreation') return protocol; if (ref === 'rentalAdditionState.bindSession') bound++; },
};
(async () => {
  await start.handler(ctx,{token:'fixture',bookingId:booking._id,requestId:addition.requestId,listingId:addition.listingId,qty:1,reason:addition.reason});
  assert.equal(captured.mode,'subscription');
  assert.equal(captured.line_items[1].price,'price_plus');
  assert.equal(captured.line_items[0].price_data.unit_amount,11500,'one-time rental line must exclude the recurring membership fee');
  assert.equal(bound,1);
  protocol = 0;
  await assert.rejects(start.handler(ctx,{token:'fixture',bookingId:booking._id,requestId:addition.requestId,listingId:addition.listingId,qty:1,reason:addition.reason}), /provider review/);
  assert.equal(captured.line_items[0].price_data.unit_amount,13400,'uncertain legacy requests must retain the original idempotent parameters');
  assert.equal(bound,1,'an overcharging legacy session must not be bound');
  protocol = 1;
  corrupt = true;
  await assert.rejects(start.handler(ctx,{token:'fixture',bookingId:booking._id,requestId:addition.requestId,listingId:addition.listingId,qty:1,reason:addition.reason}), /provider review/);
  assert.equal(bound,1,'a foreign session must not be bound');
  corrupt = false;
  addition.sessionId = 'cs_test_new';
  addition.membershipLineProtocol = 1;
  retrieved = {id:addition.sessionId,url:'https://checkout.stripe.com/c/pay/cs_test_new',status:'open',payment_status:'unpaid',mode:'subscription',currency:'gbp',amount_total:13400,metadata:captured.metadata};
  assert.equal((await start.handler(ctx,{token:'fixture',bookingId:booking._id,requestId:addition.requestId,listingId:addition.listingId,qty:1,reason:addition.reason})).url,retrieved.url);
  for (const mismatch of [{amount_total:13500},{currency:'usd'},{mode:'payment'},{id:'cs_test_other'},{metadata:{...retrieved.metadata,bookingId:'foreign'}}]) {
    const original = retrieved;
    retrieved = {...original,...mismatch};
    await assert.rejects(start.handler(ctx,{token:'fixture',bookingId:booking._id,requestId:addition.requestId,listingId:addition.listingId,qty:1,reason:addition.reason}), /provider review/);
    retrieved = original;
  }
  console.log('Membership addition charges the subscription fee exactly once');
})().catch(error => { console.error(error); process.exitCode = 1; });
