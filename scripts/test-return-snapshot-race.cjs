const assert = require('node:assert/strict');
const {load, db, put, setMock} = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'return-snapshot-race-fixture';
process.env.STRIPE_SECRET_KEY = 'sk_test_return_snapshot_fixture';
let providerCalls = 0;
class StripeFixture { paymentIntents = {retrieve: async () => {providerCalls++; throw Error('Unexpected provider operation');}}; }
setMock('stripe', {default: StripeFixture});
const checkout = load('convex/checkout.ts');
const bookings = load('convex/bookings.ts');
const inspections = load('convex/returnInspections.ts');
const admin = load('convex/adminAuth.ts');
const policy = load('shared/rentalSecurity.ts');
const now = Date.now();
const day = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());

async function checkRace(version, change) {
  const booking = put('bookings', {status:'active',guestEmail:'race@example.invalid',lineItems:[{listingId:'camera',title:'Camera',qty:1,start:day,end:day,lineTotal:100}],replacementValues:[{listingId:'camera',unitPence:100000}],subtotal:100,total:100,depositAmount:0,securityPolicyVersion:version});
  const ctx = {db, scheduler:{runAfter:async()=>{}}, runQuery:async(ref,args)=> {
    if(ref==='bookings.getForRefund') return bookings.getForRefund.handler(ctx,args);
    if(ref==='returnInspections.validate') return inspections.validate.handler(ctx,args);
    throw Error(`Unexpected query ${ref}`);
  }, runMutation:async(ref,args)=> {
    if(ref==='adminAuth.assertAdminInternal') return admin.assertAdminInternal.handler(ctx,args);
    if(ref==='bookings.beginReturnDecision') {
      assert.ok(args.expectedSnapshot, 'Every path must carry the action snapshot into the atomic decision');
      if(change==='booking') await db.patch(booking._id,{total:101});
      else put('rental_refunds',{bookingId:booking._id,status:'succeeded',amountPence:100});
      return bookings.beginReturnDecision.handler(ctx,args);
    }
    throw Error(`Unexpected mutation ${ref}`);
  }};
  await assert.rejects(()=>checkout.markReturned.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,actualReturnedAt:now,chargeLate:false,inspection:[{key:'legacy:0:0',condition:'good',details:'',openCase:false}]}),error=>error.data?.code==='RETURN_REVIEW_STALE',`${version} must reject changed ${change} after the action read`);
  assert.equal(booking.returnDecision,undefined);
  assert.equal(booking.status,'active');
}

(async()=>{
  for(const version of [policy.ASSESSMENT_SECURITY_POLICY_VERSION,policy.SETUP_INTENT_SECURITY_POLICY_VERSION,policy.CARD_HOLD_SECURITY_POLICY_VERSION])
    for(const change of ['booking','refund']) await checkRace(version,change);
  assert.equal(providerCalls,0,'No provider operation may execute for a stale return');
  console.log('PASS cash, saved-card and hold return paths reject booking and refund races before settlement.');
})().catch(error=>{console.error(error);process.exitCode=1});
