const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { createAuthoritativeCartMutations } = load('src/lib/authoritativeCartMutations.ts');
const { assertCheckoutPricingSnapshot, checkoutPaymentFingerprint } = load('src/lib/checkoutResume.ts');
let basket = { revision:1, fingerprint:'first', snapshot:{items:[{key:'camera'},{key:'lens'}],promo:'PROMO',membership:null} };
let installed = [], sequence = 0, calls = [];
const mutate = createAuthoritativeCartMutations({
  prepare: async () => ({capability:'session',basket,items:basket.snapshot.items}),
  execute: async (capability,revision,requestId,command) => {
    calls.push({capability,revision,requestId,command});
    assert.equal(revision,basket.revision);
    basket = { revision:revision+1, fingerprint:'revision-'+(revision+1), snapshot:command.snapshot };
    return {basket,items:basket.snapshot.items};
  },
  line:item=>item,
  install:result=>installed.push(result),
  requestId:()=>`request-${++sequence}`,
});
(async()=>{
  await Promise.all([
    mutate(items=>({items:items.filter(item=>item.key!=='camera'),result:'first'})),
    mutate(items=>({items:items.filter(item=>item.key!=='lens'),result:'second'})),
  ]);
  assert.deepEqual(basket.snapshot.items,[],'queued removals do not resurrect stale items');
  assert.deepEqual(calls.map(call=>call.revision),[1,2]);
  assert.equal(basket.snapshot.promo,'PROMO','basket-level values survive an item mutation');
  await mutate(items=>({items,result:false,unchanged:true}));
  assert.equal(calls.length,2,'a rejected/no-op mutation does not write a revision');
  assert.equal(installed.length,2);
  await mutate(items=>({items,promo:'NEWCODE',result:undefined}));
  assert.equal(basket.snapshot.promo,'NEWCODE','promotion changes commit with the same revision boundary');
  await mutate(()=>({items:[],result:undefined,clearBasket:true}));
  assert.equal(basket.snapshot.promo,null,'clearing a basket also clears its promotion');
  assert.equal(basket.snapshot.membership,null,'clearing a basket also clears membership consent');
  await mutate(items=>({items:[...items,{key:'camera'}],result:undefined}));
  await mutate(items=>({items:[...items,{...items[0],key:'camera-copy'}],result:undefined}));
  assert.deepEqual(basket.snapshot.items.map(item=>item.key),['camera','camera-copy'],'duplicate action commits a distinct line');
  basket={...basket,snapshot:{...basket.snapshot,membership:{tier:'pro',intro:'trial'}}};
  await mutate(items=>({items:items.map(item=>item.key==='camera'?{key:'replacement'}:item),result:undefined,clearMembership:true}));
  assert.deepEqual(basket.snapshot.items.map(item=>item.key),['replacement','camera-copy'],'a swap retains unaffected items');
  assert.equal(basket.snapshot.membership,null,'a swap cannot retain stale membership consent');
  const pricedLine = {key:'priced',listingId:'camera',start:'2030-11-06',end:'2030-11-08'};
  const saved = {revision:20,fingerprint:'quote',snapshot:{items:[pricedLine],promo:'OLD',membership:null}};
  const expectedPricing = checkoutPaymentFingerprint(saved.snapshot.items,null,'OLD','account');
  const changed = {...saved,revision:21,fingerprint:'changed',snapshot:{...saved.snapshot,promo:'NEW'}};
  let writeCount = 0;
  const raced = createAuthoritativeCartMutations({prepare:async()=>({capability:'session',basket:changed,items:changed.snapshot.items}),execute:async()=>{writeCount++;throw Error('unexpected write')},line:item=>item,install:()=>{},requestId:()=> 'race-request-0001'});
  await assert.rejects(()=>raced((items,snapshot)=>{
    assertCheckoutPricingSnapshot(items,snapshot.membership,snapshot.promo,'account',expectedPricing);
    return {items:items.map(item=>({...item,end:'2030-11-09'})),result:undefined};
  }),/pricing options changed/i,'a newer authoritative promo invalidates the in-flight date quote');
  assert.equal(writeCount,0,'stale pricing never reaches a basket commit');
  const failing = createAuthoritativeCartMutations({prepare:async()=>({capability:'session',basket,items:[]}),execute:async()=>{throw Error('uncertain response')},line:item=>item,install:()=>{throw Error('must not install')},requestId:()=> 'failure-request'});
  await assert.rejects(()=>failing(()=>({items:[{key:'new'}],result:true})),/uncertain response/,'an uncertain commit must never install a guessed result');
  console.log('PASS gated authoritative cart adapter: queued operations use fresh revisions and preserve basket fields.');
})().catch(error=>{console.error(error);process.exitCode=1;});
