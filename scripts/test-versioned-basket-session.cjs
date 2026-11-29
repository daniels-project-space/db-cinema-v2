const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { ensureVersionedBasketSession } = load('src/lib/versionedBasketSession.ts');
const values = new Map([['dbc_cart_v1','[]']]);
const storage = { getItem:key=>values.get(key)??null, setItem:(key,value)=>values.set(key,value) };
let tail = Promise.resolve();
const locks = { request:(_name,action)=>{const result=tail.then(action);tail=result.then(()=>undefined,()=>undefined);return result;} };
const bootstrap = { items:[],promo:null,membership:null };
const baseline = { basket:'[]',promo:null,membership:null };
let revision=0, issues=0, boots=0, loseReply=true;
const originalFetch = global.fetch;
global.fetch = async (_url,options) => {
  const body=JSON.parse(options.body);
  if(body.type==='issue'){issues++;return Response.json({capability:'capability',revision:0});}
  if(body.type==='read')return Response.json({revision,fingerprint:String(revision),snapshot:bootstrap});
  if(body.type==='execute'){boots++;revision=1;if(loseReply){loseReply=false;throw Error('lost response');}return Response.json({revision,fingerprint:'1',snapshot:bootstrap});}
  throw Error('unexpected request');
};
(async()=>{
  await assert.rejects(()=>ensureVersionedBasketSession(storage,undefined,bootstrap,baseline),/cannot safely synchronize/);
  await assert.rejects(()=>ensureVersionedBasketSession(storage,locks,bootstrap,baseline),/could not be confirmed/,'a lost response is treated as uncertain');
  assert.equal(await ensureVersionedBasketSession(storage,locks,bootstrap,baseline),'capability','a retry reads the committed snapshot instead of bootstrapping twice');
  assert.equal(issues,1);assert.equal(boots,1);
  values.delete('dbc_guest_basket_v2_session');revision=0;loseReply=false;
  const capabilities=await Promise.all([ensureVersionedBasketSession(storage,locks,bootstrap,baseline),ensureVersionedBasketSession(storage,locks,bootstrap,baseline)]);
  assert.deepEqual(capabilities,['capability','capability']);assert.equal(issues,2);assert.equal(boots,2);
  values.delete('dbc_guest_basket_v2_session');values.set('dbc_cart_v1','["changed"]');
  await assert.rejects(()=>ensureVersionedBasketSession(storage,locks,bootstrap,baseline),/changed in an older tab/,'a legacy write before lock acquisition cannot bootstrap a stale snapshot');
  assert.equal(issues,2,'conflict is detected before capability issuance');
  console.log('PASS versioned guest session issuance, lost-reply recovery and serialized bootstrap; not a legacy-tab fence');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{global.fetch=originalFetch});
