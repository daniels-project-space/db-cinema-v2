const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const {ConvexReactClient}=require('convex/react');
const credits=h.load('convex/accountCredits.ts');
const original={now:Date.now,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout,document:global.document,window:global.window,fetch:global.fetch};
let clock=Date.UTC(2030,0,1),serial=0;const start=clock,timers=new Map(),listeners=new Map();
Date.now=()=>clock;global.setTimeout=(callback,ms)=>{const id=++serial;timers.set(id,{callback,at:clock+ms});return id};global.clearTimeout=id=>timers.delete(id);
global.document={visibilityState:'visible',addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name)}};
global.window={addEventListener:global.document.addEventListener,removeEventListener:global.document.removeEventListener};
global.fetch=()=>{throw Error('Network is forbidden in the credit-expiry fixture')};
const account=h.put('accounts',{email:'expiry-refresh@example.invalid'});h.put('sessions',{token:'owned-expiry-token',accountId:account._id,expiresAt:start+86400000});
for(const [amount,expiry]of [[10,100],[5,5000]])h.put('credits',{accountId:account._id,kind:'earned',currency:'GBP',amount,remaining:amount,status:'active',createdAt:start-1000,expiresAt:start+expiry});
const ctx={db:h.db},states=[],effects=[],requests=[],cache=new Map();let stateIndex=0,effectIndex=0,pendingEffects=[],live;
const react={useState:initial=>{const index=stateIndex++;if(!(index in states))states[index]=initial;return[states[index],value=>{states[index]=typeof value==='function'?value(states[index]):value}]},useEffect:(callback,deps)=>{const index=effectIndex++,before=effects[index];if(!before||deps.some((v,i)=>!Object.is(v,before.deps[i]))){before?.cleanup?.();const effect={deps,cleanup:null};effects[index]=effect;pendingEffects.push(()=>{effect.cleanup=callback()})}}};
let readsToFail=0;
const client={query:ConvexReactClient.prototype.query,watchQuery:(_query,args)=>{
 const key=JSON.stringify(args);requests.push(args);
 if(args.refreshAt!==undefined&&readsToFail>0){readsToFail--;throw Error('Temporary credit query failure');}
 return{localQueryResult:()=>cache.get(key),onUpdate:callback=>{let alive=true;Promise.resolve().then(async()=>{const value=await credits.balance.handler(ctx,args);cache.set(key,value);if(alive)callback()});return()=>{alive=false}}};
}};
let liveFailed=false, subscriptionArgs;
h.setMock('react',react);h.setMock('convex/react',{useConvex:()=>client});
h.setMock('@/lib/useOptionalConvexQuery',{useOptionalConvexQuery:(_ref,args)=>{subscriptionArgs=args;return {data:live,failed:liveFailed}}});
const {useCreditBalance}=h.load('src/components/account/useCreditBalance.ts');
function render(token='owned-expiry-token',refreshAt){stateIndex=0;effectIndex=0;const result=useCreditBalance(token,refreshAt),run=pendingEffects;pendingEffects=[];for(const fn of run)fn();return result;}
const settle=async()=>{for(let i=0;i<40;i++)await Promise.resolve()};
async function fireTimer(at){
 const next=[...timers.entries()].find(([,timer])=>timer.at===at);
 assert(next,`Expected a scheduled check at ${at-start} ms`);
 clock=at;timers.delete(next[0]);next[1].callback();await settle();
}
(async()=>{
 live=await credits.balance.handler(ctx,{token:'owned-expiry-token'});cache.set(JSON.stringify({token:'owned-expiry-token'}),live);
 assert.equal(render().available,15);clock=start+101;
 assert.equal((await client.query('accountCredits.balance',{token:'owned-expiry-token'})).available,15,'The real installed Convex query method reproduces the cached pre-expiry result');
 readsToFail=1;
 await fireTimer(start+101);
 assert.equal(render(),undefined,'A failed forced check never displays the stale £15');
 await fireTimer(start+1101);
 assert.equal(render().available,5,'The mounted wallet recovers the remaining £5 through the real cache-bypassing query');
 const refreshed=requests.find(args=>args.refreshAt===clock);assert(refreshed&&refreshed.token==='owned-expiry-token','Fresh reads retain account ownership and use a distinct cache key');
 readsToFail=4;clock=start+5001;listeners.get('visibilitychange')();await settle();
 assert.equal(render(),undefined,'A failure after the second expiry clears its displayed amount');
 for(const offset of [6001,8001,12001]){await fireTimer(start+offset);assert.equal(render(),undefined);}
 assert.equal(timers.size,0,'An offline wallet does not retry without a bound');
 const beforeReconnect=requests.length;
 clock=start+12002;listeners.get('online')();listeners.get('visibilitychange')();await settle();
 assert.equal(requests.length,beforeReconnect+1,'Coming online and resuming visibility share one pending check');
 assert.equal(render().available,0,'Reconnect recovers without restoring expired credits, even after scheduled retries stop');
 assert.equal((await credits.balance.handler(ctx,{token:'owned-expiry-token',refreshAt:start-50000})).available,0,'The server uses its own clock, never the supplied refresh marker');
 const unavailableIssueHistory = {
   db: new Proxy(h.db, { get(target,key) {
     if (key !== 'query') return Reflect.get(target,key);
     return table => {
       if (table === 'credit_issues') throw Error('Credit issue history is temporarily unavailable');
       return target.query(table);
     };
   } }),
 };
 const walletWithoutHistory=await credits.balance.handler(unavailableIssueHistory,{token:'owned-expiry-token'});
 assert.equal(walletWithoutHistory.status,'available','An optional recent-credit lookup does not block the wallet');
 assert.equal(walletWithoutHistory.available,0);
 assert.equal(walletWithoutHistory.recentIssue,null,'Do not reconstruct the optional latest issue from incomplete history');
 live={accountId:'other-account',available:9,nextExpiry:null};assert.equal(render('other-token').available,9,'A cached expiry refresh cannot leak into another account');
 live=undefined;liveFailed=true;
 assert.equal(render('other-token').status,'unavailable');
 assert.equal(render('other-token').available,null,'A failed subscription exposes no previous balance');
 liveFailed=false;live={accountId:'other-account',status:'available',available:12,nextExpiry:null};
 assert.equal(render('other-token',clock).available,12);
 assert.deepEqual(subscriptionArgs,{token:'other-token',refreshAt:clock},'An explicit retry opens a new subscription for the same account');
 console.log('PASS actual credit hook and ledger handler: cached expiry, transient failure recovery, bounded retries, one reconnect check, server clock and account isolation.');
})().catch(error=>{console.error(error.stack);process.exitCode=1}).finally(()=>{for(const effect of effects)effect?.cleanup?.();Date.now=original.now;global.setTimeout=original.setTimeout;global.clearTimeout=original.clearTimeout;global.document=original.document;global.window=original.window;global.fetch=original.fetch});
