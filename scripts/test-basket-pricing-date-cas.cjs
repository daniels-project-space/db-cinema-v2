const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const guest = load('convex/guestBasketSnapshot.ts');
const account = load('convex/accountBasketSnapshot.ts');
const context = { db, scheduler: { runAfter: async () => {} } };
const line = { key:'camera', listingId:'camera', start:'2030-01-01', end:'2030-01-03' };

async function testPath(name, read, execute) {
  const seeded = await execute(0, `${name}-initial-00001`, {type:'add',line});
  const beforePromo = await read();
  assert.equal(beforePromo.revision, seeded.revision);
  const promoted = await execute(beforePromo.revision, `${name}-promo-000001`, {type:'promo',promo:'NEW'});
  const staleDates = {...beforePromo.snapshot,items:[{...line,end:'2030-01-04'}]};
  await assert.rejects(() => execute(beforePromo.revision, `${name}-dates-000001`, {type:'commit',snapshot:staleDates}), /changed in another session/i, `${name}: promo wins before the date write`);
  assert.deepEqual((await read()).snapshot,promoted.snapshot);
  const beforeMember = await read();
  const selected = await execute(beforeMember.revision, `${name}-member-00001`, {type:'membership',membership:{tier:'pro',intro:'trial'}});
  await assert.rejects(() => execute(beforeMember.revision, `${name}-dates-000002`, {type:'commit',snapshot:{...beforeMember.snapshot,items:[{...line,end:'2030-01-04'}]}}), /changed in another session/i, `${name}: membership wins before the date write`);
  assert.deepEqual((await read()).snapshot,selected.snapshot);
}

(async () => {
  const capability = 'f'.repeat(64);
  await guest.initialize.handler(context, {capability});
  await testPath('guest', () => guest.read.handler(context,{capability}), (expectedRevision,requestId,command) => guest.execute.handler(context,{capability,expectedRevision,requestId,command}));
  process.env.ACCOUNT_BASKET_SNAPSHOT_ENABLED = 'true';
  process.env.ACCOUNT_BASKET_SNAPSHOT_SECRET = 'x'.repeat(32);
  const customer = put('accounts',{email:'cas-test@example.invalid'});
  put('sessions',{accountId:customer._id,token:'cas-test-token',expiresAt:Date.now()+60000});
  const token = 'cas-test-token';
  await account.read.handler(context,{token});
  await testPath('account', () => account.read.handler(context,{token}), (expectedRevision,requestId,command) => account.execute.handler(context,{token,expectedRevision,requestId,command}));
  console.log('PASS guest and account basket handlers reject stale date commits after pricing changes.');
})().catch(error => { console.error(error); process.exitCode=1; });
