const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{CartProvider,useCart}from'./src/components/cart/CartProvider';import{usePromo}from'./src/components/cart/usePromo';import{cartReplacementSnapshot}from'./shared/cartReplacementSet';import{checkoutPaymentFingerprint}from'./src/lib/checkoutResume';function Probe(){const cart=useCart();window.cart=cart;window.promo=usePromo(cart.eligibleSubtotal);window.snapshot=()=>cartReplacementSnapshot(cart.items);window.paymentFingerprint=()=>checkoutPaymentFingerprint(cart.items,cart.membership,cart.promo,cart.checkoutScope);return <div id="ready">{cart.items.length}</div>}createRoot(document.getElementById('root')).render(<CartProvider><Probe/></CartProvider>);`;
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", plugins: [{ name: "fixtures", setup(build) {
    build.onLoad({filter:/CartProvider\.tsx$/},async args=>({loader:'tsx',resolveDir:path.dirname(args.path),contents:fs.readFileSync(args.path,'utf8').replace('if (!mutationQueue.current) mutationQueue.current = createCartMutationQueue();','if (!mutationQueue.current) mutationQueue.current = createCartMutationQueue(); (window as any).fixtureCartQueue = mutationQueue.current;')}));
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/lib\/session|@\/lib\/dates|\.\/CheckoutStatus)$/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", contents:
      args.path === "convex/react" ? `export const useQuery=ref=>String(ref)==='settings.get'?({rentalCheckoutEnabled:true}):undefined;export const useQueries=()=>({});export const useMutation=ref=>async args=>window.fixtureMutation?window.fixtureMutation(String(ref),args):({});export const useAction=()=>async(args)=>window.fixtureQuote(args);export const useConvex=()=>({query:async()=>window.fixtureListings||[]});` :
      args.path === "./CheckoutStatus" ? `export const useCheckoutStatus=()=>({enabled:true});` :
      args.path === "@cvx/_generated/api" ? `const node=(path='')=>new Proxy({}, {get:(_target,key)=>key===Symbol.toPrimitive?()=>path:key===Symbol.for('functionName')?path.replace(/\\.([^.]*)$/,':$1'):node(path?path+'.'+key:key)});export const api=node();` :
      args.path === "@/components/account/AccountProvider" ? `export const useAccount=()=>window.fixtureAccount||({token:null,me:null,loading:false});` :
      args.path === "@/lib/session" ? `export const getSessionId=()=>"fixture";` :
      `export const dayMs=v=>Date.parse(v+'T00:00:00Z');export const rentalDayMs=v=>Date.parse(String(v).slice(0,10)+'T00:00:00Z');export const daysInclusive=(a,b)=>Math.round((dayMs(b)-dayMs(a))/86400000)+1;` }));
  }}] , banner:{js:"var process={env:{NODE_ENV:'development',NEXT_PUBLIC_CONVEX_URL:'https://fixture.convex.cloud',NEXT_PUBLIC_CONVEX_SITE_URL:'https://fixture.convex.site'}};"} });
  let issued=0,bootstrapped=0,gatewayRow={revision:0,fingerprint:'empty',snapshot:{items:[],promo:null,membership:null}};
  const server = http.createServer((req, res) => { if (req.url === "/bundle.js") { res.setHeader("content-type", "text/javascript"); return res.end(bundle.outputFiles[0].text); } if(req.url==='/api/basket-v2'&&req.method==='POST'){let text='';req.on('data',chunk=>text+=chunk);req.on('end',()=>{const body=JSON.parse(text);let result;if(body.type==='issue'){issued++;result={...gatewayRow,capability:'shared-capability'};}else if(body.type==='execute'){if(body.expectedRevision!==gatewayRow.revision){res.statusCode=409;return res.end('{}');}const snapshot=body.command.type==='bootstrap'?body.command.snapshot:{...gatewayRow.snapshot,items:[...gatewayRow.snapshot.items,body.command.line]};if(body.command.type==='bootstrap')bootstrapped++;gatewayRow={revision:gatewayRow.revision+1,fingerprint:`revision-${gatewayRow.revision+1}`,snapshot};result=gatewayRow;}else result=gatewayRow;res.setHeader('content-type','application/json');res.end(JSON.stringify(result));});return;} res.setHeader("content-type", "text/html"); res.end('<div id="root"></div><script src="/bundle.js"></script>'); });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-time-race-"));
  const chromeErrors = [];
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  chrome.stderr.on("data", chunk => chromeErrors.push(String(chunk)));
  let browser, secondBrowser;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    const devToolsActivePort = path.join(profile, "DevToolsActivePort");
    for (let attempt = 0; attempt < 300; attempt++) {
      if (chrome.exitCode !== null) break;
      try {
        const candidate = fs.readFileSync(devToolsActivePort, "utf8").split("\n")[0];
        if (/^\d+$/.test(candidate)) { port = candidate; break; }
      } catch {}
      await wait(100);
    }
    assert(port, `Headless Chrome did not publish DevToolsActivePort${chrome.exitCode !== null ? ` (exit ${chrome.exitCode})` : " within 30 seconds"}${chromeErrors.length ? `: ${chromeErrors.join("").slice(-1600)}` : ""}`);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; browser = await connect();
    await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable"); await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart?.hydrated"); attempt++) await wait(50);
    assert.equal(await browser.evaluate("window.cart?.hydrated"),true,"The basket restores before the first timed replacement");
    const promoStorageFailure = await browser.evaluate(`(async()=>{
      const original=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){if(key==='dbc_promo_v1')throw new Error('fixture storage unavailable');return original.call(this,key,value)};
      try{return await window.cart.setPromoAsync('FIXTURE').then(()=>null,error=>error.message)}finally{Storage.prototype.setItem=original}
    })()`);
    assert.match(promoStorageFailure,/promo code.*saved/i,'An async promo save must reject when local storage rejects the write');
    assert.notEqual(await browser.evaluate("window.cart.promo"),'FIXTURE','A failed promo save must not install a transient code');
    await browser.evaluate("window.cart.setPromoAsync('FIXTURE')");
    for(let attempt=0;attempt<30&&await browser.evaluate("window.cart.promo")!=='FIXTURE';attempt++)await wait(30);
    assert.equal(await browser.evaluate("localStorage.getItem('dbc_promo_v1')"),'FIXTURE','A successful promo save persists before it resolves');
    const failedPromoRemoval = await browser.evaluate(`(async()=>{
      const original=Storage.prototype.removeItem;
      Storage.prototype.removeItem=function(key){if(key==='dbc_promo_v1')throw new Error('fixture storage unavailable');return original.call(this,key)};
      try{
        const replace=await window.cart.replaceAsync([]).then(()=>null,error=>error.message);
        const paidClear=await window.cart.clearIfCheckoutFingerprintAsync(window.paymentFingerprint(),()=>true,'cs_fixture').then(()=>null,error=>error.message);
        return {replace,paidClear,stored:localStorage.getItem('dbc_promo_v1')};
      }finally{Storage.prototype.removeItem=original}
    })()`);
    for (const path of ['replace','paidClear']) assert.match(failedPromoRemoval[path],/promo code.*saved/i,`${path} must report failed promo removal`);
    assert.equal(failedPromoRemoval.stored,'FIXTURE','Failed removal preserves the stored promo for retry');
    assert.equal(await browser.evaluate("window.cart.promo"),'FIXTURE','Failed removal leaves the active promo intact');
    await browser.evaluate(`window.cart.replace([{key:'fixture-paid',listingId:'camera',slug:'camera',title:'Camera',heroImage:null,start:'2030-11-06',end:'2030-11-08',days:3,perDay:30,total:90,deposit:0}])`);
    for(let i=0;i<60&&await browser.evaluate("window.cart.items.length")!==1;i++)await wait(30);
    await browser.evaluate("window.cart.setPromoAsync('PROBE')");
    const cleanupCase = process.env.DBC_PAID_CLEANUP_CASE || 'basket';
    assert(['basket','membership','concurrent'].includes(cleanupCase), 'Known paid cleanup storage fixture');
    if (cleanupCase === 'membership') {
      await browser.evaluate("window.cart.setMembership({tier:'studio',intro:'none',termsAccepted:true})");
      for(let i=0;i<60&&!await browser.evaluate("localStorage.getItem('dbc_membership_selection_v1')");i++)await wait(30);
      assert(await browser.evaluate("!!localStorage.getItem('dbc_membership_selection_v1')"),'Fixture membership was persisted');
    }
    if (cleanupCase === 'concurrent') {
      const competing = await browser.evaluate(`(async()=>{
        const original=Storage.prototype.removeItem;
        Storage.prototype.removeItem=function(key){
          if(key==='dbc_promo_v1'){
            const newer=JSON.parse(localStorage.getItem('dbc_cart_v1'));
            newer[0].end='2030-11-09';
            localStorage.setItem('dbc_cart_v1',JSON.stringify(newer));
          }
          return original.call(this,key);
        };
        try{await window.cart.clearIfCheckoutFingerprintAsync(window.paymentFingerprint(),()=>true,'cs_fixture');return JSON.parse(localStorage.getItem('dbc_cart_v1'))}finally{Storage.prototype.removeItem=original}
      })()`);
      assert.equal(competing[0]?.end,'2030-11-09','Paid cleanup must not overwrite a newer basket written after its initial check');
    } else {
    const failedBasketClear = await browser.evaluate(`(async()=>{
      const fixtureCase=${JSON.stringify(cleanupCase)}, method=fixtureCase==='basket'?'setItem':'removeItem', key=fixtureCase==='basket'?'dbc_cart_v1':'dbc_membership_selection_v1';
      const original=Storage.prototype[method];
      Storage.prototype[method]=function(k,value){if(k===key)throw Error('fixture storage unavailable');return original.call(this,k,value)};
      try{const result=await window.cart.clearIfCheckoutFingerprintAsync(window.paymentFingerprint(),()=>true,'cs_fixture').then(cleared=>({cleared}),error=>({error:error.message}));await new Promise(r=>setTimeout(r,150));return result}finally{Storage.prototype[method]=original}
    })()`);
    assert.notEqual(failedBasketClear.cleared,true,`Paid basket cleanup must not claim success when ${cleanupCase} storage fails`);
    }
    const setup = `const item=(key,id)=>({key,listingId:id,slug:id,title:id,heroImage:null,start:'2030-11-06',end:'2030-11-08',days:3,perDay:100,total:300,deposit:0});`;
    await browser.evaluate(`(()=>{${setup}const source={...item('source','unavailable'),end:'2030-11-06',days:1,pickupTime:'09:00',returnTime:'10:00'};const later={...item('later','replacement'),end:'2030-11-06',days:1,pickupTime:'14:00',returnTime:'16:00'};window.cart.replace([source,later]);window.cart.switchItem(source.key,{...source,listingId:'replacement',title:'replacement',slug:'replacement'});})()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart.items.length===2&&window.cart.items.every(item=>item.listingId==='replacement')"); attempt++) await wait(30);
    assert.deepEqual(await browser.evaluate("window.cart.items.map(item=>[item.pickupTime,item.returnTime])"),[['09:00','10:00'],['14:00','16:00']],'Switching to the same listing preserves both different same-day periods');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('blocked-copy','unavailable'),item('held-copy','replacement')])})()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart.items[0]?.key==='blocked-copy'"); attempt++) await wait(30);
    const uncheckedCopy = await browser.evaluate(`(async()=>{${setup}try{await window.cart.switchItemAsync('blocked-copy',item('unused','replacement'));return null}catch(error){return error.message}})()`);
    assert.match(uncheckedCopy,/already in your basket/,'An unchecked replacement cannot duplicate a matching rental');
    await browser.evaluate(`(async()=>{${setup}await window.cart.switchItemAsync('blocked-copy',item('unused','replacement'),window.snapshot())})()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart.items[0]?.listingId==='replacement'"); attempt++) await wait(30);
    const copyKeys = await browser.evaluate("window.cart.items.filter(item=>item.listingId==='replacement').map(item=>item.key)");
    assert.equal(new Set(copyKeys).size,2,'A stock-checked individual switch keeps two separately identified copies');
    assert.equal(copyKeys[1],'held-copy','The existing rental stays in place');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('set-source','unavailable')]);window.cart.setMembership({tier:'studio',intro:'none',termsAccepted:true})})()`);
    for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.cart.membership');attempt++)await wait(30);
    assert.equal(await browser.evaluate('!!window.cart.membership'),true,'The renter selected a membership before replacing the kit');
    await browser.evaluate(`(()=>{${setup}window.cart.switchSet(window.snapshot(),['set-source'],[item('new','alternative')])})()`);
    for(let attempt=0;attempt<100&&await browser.evaluate('!!window.cart.membership');attempt++)await wait(30);
    assert.equal(await browser.evaluate('window.cart.membership'),null,'Replacing a set clears stale membership consent just like replacing a single item');
    const batchResult = await browser.evaluate(`(()=>{${setup}window.cart.replace(Array.from({length:99},(_,index)=>item('key-'+index,'item-'+index)));const batch=window.cart.addMany([item('a','new-a'),item('b','new-b')]);const first=window.cart.add(item('c','new-c'));const second=window.cart.add(item('d','new-d'));return{batch,first,second}})()`);
    assert.deepEqual(batchResult,{batch:false,first:true,second:false},'Rapid additions use the latest basket and an oversized batch is wholly rejected');
    for (let attempt = 0; attempt < 100 && await browser.evaluate('window.cart.items.length') !== 100; attempt++) await wait(30);
    assert.equal(await browser.evaluate("window.cart.items.some(item=>item.listingId==='new-a'||item.listingId==='new-b')"),false,'Rejected batch adds no partial lines');
    assert.equal(await browser.evaluate("window.cart.items.some(item=>item.listingId==='new-c')"),true,'The single permitted addition is retained');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('one','camera'),item('two','lens')]);})()`);
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items.length") !== 2; attempt++) await wait(30);
    const result = await browser.evaluate(`(()=>{${setup}const old=window.snapshot();window.cart.replace([item('new','other'),item('two','lens')]);let shared,individual;try{window.cart.updateAllTimes('10:00','11:00',[270,270],undefined,old)}catch(e){shared=e.message}try{window.cart.updateDates('two','2030-11-06','2030-11-08',270,'10:00','11:00',undefined,{expectedBasket:old})}catch(e){individual=e.message}return{shared,individual}})()`);
    assert.match(result.shared, /basket changed/i); assert.match(result.individual, /basket changed/i);
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items[0]?.key") !== "new"; attempt++) await wait(30);
    assert.deepEqual(await browser.evaluate("window.cart.items.map(({key,total})=>({key,total}))"), [{ key: "new", total: 300 }, { key: "two", total: 300 }]);
    const staleSibling = await browser.evaluate(`(()=>{${setup}const items=[item('one','camera'),item('two','lens')];window.cart.replace(items);const expected=JSON.stringify(items.map(({heroImage,imageSources,...rental})=>rental));window.cart.replace([items[0],{...items[1],start:'2030-11-07'}]);try{window.cart.shiftItemDates('one',expected,{start:items[0].start,end:items[0].end},'2030-11-09','2030-11-10',150,'10:00','10:30','Updated');return null}catch(error){return error.message}})()`);
    assert.match(staleSibling, /basket changed/i, 'An intervening change to a different line invalidates a stock-backed time suggestion');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('priced','camera')]);window.cart.setMembership({tier:'studio',intro:'none',termsAccepted:true});window.cart.setPromo('FIRST')})()`);
    for(let attempt=0;attempt<100&&!await browser.evaluate(`window.cart.membership&&window.cart.promo==='FIRST'&&window.cart.checkoutScope`);attempt++)await wait(30);
    const stalePricing = await browser.evaluate(`(async()=>{const expected=window.snapshot(),pricing=window.paymentFingerprint();window.cart.setPromo('SECOND');try{await window.cart.updateDatesAsync('priced','2030-11-06','2030-11-09',350,undefined,undefined,undefined,{expectedBasket:expected,expectedPricing:pricing,preserveMembership:true});return null}catch(error){return error.message}})()`);
    assert.match(stalePricing,/pricing options changed/i,'A promo change invalidates a pending date quote at the mutation boundary');
    assert.equal(await browser.evaluate(`window.cart.items[0].end`),'2030-11-08','Rejected stale pricing leaves the dates unchanged');
    const acceptedShift = await browser.evaluate(`(()=>{${setup}const items=[item('one','camera'),item('two','lens')];window.cart.replace(items);const expected=JSON.stringify(items.map(({heroImage,imageSources,...rental})=>rental));window.cart.replace([{...items[0],heroImage:'/fresh.jpg'},items[1]]);window.cart.shiftItemDates('one',expected,{start:items[0].start,end:items[0].end},'2030-11-09','2030-11-10',150,'10:00','10:30','Updated');return true})()`);
    assert.equal(acceptedShift, true, 'A catalogue image refresh does not invalidate the unchanged rental');
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items[0]?.start") !== '2030-11-09'; attempt++) await wait(30);
    assert.equal(await browser.evaluate("window.cart.items[0]?.total"), 150, 'A valid suggestion applies its fresh quote');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('camera','camera'),{...item('offer','cage'),offerType:'checkout-accessory-v1'}])})()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart.items[1]?.key==='offer'"); attempt++) await wait(30);
    const accessoryRemoval = await browser.evaluate(`(async()=>{
      const expected={scope:window.cart.checkoutScope,basket:window.snapshot()};
      const scopeError=await window.cart.removeManyAsync(['offer'],{...expected,scope:'account:other'}).then(()=>null,error=>error.message);
      const staleError=await window.cart.removeManyAsync(['offer'],{...expected,basket:'[]'}).then(()=>null,error=>error.message);
      await window.cart.removeManyAsync(['offer'],expected);
      return {scopeError,staleError};
    })()`);
    assert.match(accessoryRemoval.scopeError,/session changed/i);
    assert.match(accessoryRemoval.staleError,/basket changed/i);
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items.length") !== 1; attempt++) await wait(30);
    assert.deepEqual(await browser.evaluate("window.cart.items.map(item=>item.key)"),['camera'],'A current scoped removal updates only the explicitly selected accessory');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('one','camera'),item('two','camera')])})()`);
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items[0]?.key") !== 'one'; attempt++) await wait(30);
    await browser.evaluate(`window.cart.updateAllTimes('10:00','11:00',[270,270],undefined,window.snapshot())`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart.items.every(item=>item.pickupTime==='10:00')"); attempt++) await wait(30);
    await browser.evaluate(`window.cart.updateDates(window.cart.items[1].key,'2030-11-06','2030-11-08',280,'12:00','13:00',undefined,{expectedBasket:window.snapshot()})`);
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items[1].pickupTime") !== '12:00'; attempt++) await wait(30);
    await browser.evaluate(`window.cart.updateDates(window.cart.items[1].key,'2030-11-06','2030-11-08',270,'10:00','11:00',undefined,{expectedBasket:window.snapshot()})`);
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items[1].pickupTime") !== '10:00'; attempt++) await wait(30);
    const duplicates = await browser.evaluate(`window.cart.items.map(({key,pickupTime,returnTime,total})=>({key,pickupTime,returnTime,total}))`);
    assert.equal(new Set(duplicates.map(item=>item.key)).size,2,'Identical quantities keep distinct React/cart keys');
    assert(duplicates.every(item=>item.pickupTime==='10:00'&&item.returnTime==='11:00'&&item.total===270),'An individual quantity can return to the shared schedule without modifying its sibling');
    const selectionRace = await browser.evaluate(`(()=>{const expected=window.paymentFingerprint();window.cart.setPromo('NEWCODE');return window.cart.clearIfCheckoutFingerprint(expected)})()`);
    assert.equal(selectionRace,false,'A same-tick newer promo must not be erased by an old payment');
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.promo") !== 'NEWCODE'; attempt++) await wait(30);
    const membershipRace = await browser.evaluate(`(()=>{const expected=window.paymentFingerprint();window.cart.setMembership({tier:'studio',intro:'none',termsAccepted:true});return window.cart.clearIfCheckoutFingerprint(expected)})()`);
    assert.equal(membershipRace,false,'A same-tick newer membership must not be erased by an old payment');
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.cart.membership"); attempt++) await wait(30);
    assert.equal(await browser.evaluate("window.cart.promo"),'NEWCODE','The new promo survives the stale completion');
    assert.equal(await browser.evaluate("window.cart.membership.tier"),'studio','The new membership survives the stale completion');
    await browser.evaluate('window.cart.setMembership(null)');
    for (let attempt = 0; attempt < 100 && await browser.evaluate('window.cart.membership !== null'); attempt++) await wait(30);
    const guestFingerprint = await browser.evaluate('window.paymentFingerprint()');
    await browser.evaluate(`(()=>{window.fixtureCartQueue(()=>new Promise(resolve=>window.releaseCartQueue=resolve));window.pendingCleanup=window.cart.clearIfCheckoutFingerprintAsync(window.paymentFingerprint(),()=>true,'cs_test_old')})()`);
    await browser.evaluate("window.fixtureAccount={token:'queued-other',me:{_id:'queued-other'},loading:false};window.cart.open()");for(let attempt=0;attempt<100&&await browser.evaluate("window.cart.checkoutScope")!=='account:queued-other';attempt++)await wait(30);await browser.evaluate('window.releaseCartQueue()');assert.equal(await browser.evaluate('window.pendingCleanup'),false,'a queued old-account cleanup cannot clear a different account basket');assert.equal(await browser.evaluate('window.cart.items.length'),2,'account switch preserves the current basket');
    await browser.evaluate("window.fixtureAccount={token:null,me:null,loading:false};window.cart.close()");for(let attempt=0;attempt<100&&await browser.evaluate("window.cart.checkoutScope")!=='guest';attempt++)await wait(30);
    await browser.evaluate("window.fixtureAccount={token:'other',me:{_id:'other'},loading:false};window.cart.setPromo('OTHER')");
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.checkoutScope") !== 'account:other'; attempt++) await wait(30);
    await browser.evaluate("window.cart.setPromo('NEWCODE')");
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.promo") !== 'NEWCODE'; attempt++) await wait(30);
    assert.equal(await browser.evaluate(`window.cart.clearIfCheckoutFingerprint(${JSON.stringify(guestFingerprint)})`), false, 'A guest payment cannot clear a different account basket');
    assert.equal(await browser.evaluate("window.cart.clearIfCheckoutFingerprint(JSON.stringify(window.cart.items.map(({key,listingId,start,end,pickupTime,returnTime,offerType})=>[key??'',listingId,start,end,pickupTime??'',returnTime??'',offerType??'']).sort((left,right)=>JSON.stringify(left).localeCompare(JSON.stringify(right)))))"),false,'An older items-only binding cannot clear unknown newer selections');
    const clearResult = await browser.evaluate(`(()=>{const expected=window.paymentFingerprint();window.cart.replace(window.cart.items.map((item,index)=>index?{...item,end:'2030-11-09'}:item));const stale=window.cart.clearIfCheckoutFingerprint(expected);return {stale}})()`);
    assert.equal(clearResult.stale,false,'A mismatched checkout cannot clear a newer basket');
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.items[1]?.end") !== '2030-11-09'; attempt++) await wait(30);
    const fingerprint = await browser.evaluate(`window.paymentFingerprint()`);
    assert.equal(await browser.evaluate(`window.cart.clearIfCheckoutFingerprint(${JSON.stringify(fingerprint)})`),true,'The exact paid basket can be cleared');
    for (let attempt = 0; attempt < 100 && await browser.evaluate('window.cart.items.length') !== 0; attempt++) await wait(30);
    assert.match(await browser.evaluate(`window.cart.loadVersionedBasket('fixture-capability').then(()=> 'accepted',error=>error.message)`),/account cannot open a guest basket/i,'A guest capability cannot hydrate into a signed-in account');
    await browser.evaluate("window.fixtureAccount={token:null,me:null,loading:false};window.cart.setPromo('refresh-account-scope')");
    for (let attempt = 0; attempt < 100 && await browser.evaluate("window.cart.checkoutScope") !== 'guest'; attempt++) await wait(30);
    const prepared = await browser.evaluate(`(async()=>{
      localStorage.removeItem('dbc_guest_basket_v2_session');
      let row={revision:0,fingerprint:'empty',snapshot:{items:[],promo:null,membership:null}},issues=0,boots=0;
      const previous=window.fetch;window.fetch=async(_url,options)=>{const body=JSON.parse(options.body);let result;if(body.type==='issue'){issues++;result={...row,capability:'fixture-capability'};}else if(body.type==='execute'){boots++;row={revision:1,fingerprint:'bootstrapped',snapshot:body.command.snapshot};result=row;}else result=row;return new Response(JSON.stringify(result),{status:200,headers:{'Content-Type':'application/json'}})};
      try {const results=await Promise.all([window.cart.prepareVersionedBasket(),window.cart.prepareVersionedBasket()]);return {issues,boots,results};}finally{window.fetch=previous;localStorage.removeItem('dbc_guest_basket_v2_session');}
    })()`);
    assert.equal(prepared.issues,1,'Concurrent provider callers share one issued capability');
    assert.equal(prepared.boots,1,'Concurrent provider callers bootstrap exactly once');
    assert.equal(prepared.results[0].basket.snapshot.membership,null,'Bootstrap never restores subscription consent');
    assert.equal(prepared.results[0].basket.snapshot.promo,'refresh-account-scope','Bootstrap preserves the current promo');
    secondBrowser=await connect();await secondBrowser.cmd('Page.enable');await secondBrowser.cmd('Runtime.enable');await secondBrowser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await secondBrowser.evaluate('!!window.cart?.hydrated');attempt++)await wait(50);
    const both=await Promise.all([browser.evaluate("window.cart.prepareVersionedBasket()"),secondBrowser.evaluate("window.cart.prepareVersionedBasket()")]);
    assert.equal(issued,1,'Two actual tabs issue only one shared guest capability');
    assert.equal(bootstrapped,1,'Two actual tabs bootstrap the authoritative snapshot once');
    assert.equal(both[0].capability,both[1].capability);
    const mutation=await browser.evaluate(`(async()=>{
      window.fixtureListings=[{_id:'camera',slug:'camera',title:'Real camera',heroImage:'/real.jpg',depositAmount:50}];
      window.fixtureQuote=async args=>({items:args.items.map(item=>({...item,total:90}))});
      const line={key:'server-line',listingId:'camera',start:'2030-11-06',end:'2030-11-08',pickupTime:'10:00',returnTime:'18:00'};
      const result=await window.cart.executeVersionedBasket('shared-capability',${both[0].basket.revision},'versioned-add-0001',{type:'add',line});
      let stale;try{await window.cart.executeVersionedBasket('shared-capability',${both[0].basket.revision},'versioned-add-0002',{type:'add',line});stale='accepted';}catch(error){stale=error.name;}
      return {result,stale,visible:window.cart.items.length};
    })()`);
    assert.equal(mutation.result.items[0].title,'Real camera','Mutation hydrates from the real provider catalog and quote calls');
    assert.notEqual(mutation.stale,'accepted','A competing stale revision cannot commit');
    assert.equal(mutation.visible,0,'The disabled versioned path does not overwrite the live cart');
    await browser.evaluate("localStorage.removeItem('dbc_guest_basket_v2_session')");
    const hydration = await browser.evaluate(`(async()=>{
      const line={key:'server-line',listingId:'camera',start:'2030-11-06',end:'2030-11-08',pickupTime:'10:00',returnTime:'18:00'};
      const before={revision:1,fingerprint:'before',snapshot:{items:[line],promo:'PROMO',membership:{tier:'pro',intro:'trial'}}};
      const restored={revision:2,fingerprint:'after',snapshot:{...before.snapshot,membership:null}};
      const requests=[];window.fixtureListings=[{_id:'camera',slug:'camera',title:'Real camera',heroImage:'/real.jpg',depositAmount:50}];
      window.fixtureQuote=async args=>({items:args.items.map(item=>({...item,total:90}))});
      const previous=window.fetch;window.fetch=async (_url,options)=>{const body=JSON.parse(options.body);requests.push(body);return new Response(JSON.stringify(body.type==='execute'?restored:requests.length===1?before:restored),{status:200,headers:{'Content-Type':'application/json'}})};
      try {const result=await window.cart.loadVersionedBasket('fixture-capability');return {result,requests,visible:window.cart.items.length};}finally{window.fetch=previous;}
    })()`);
    assert.equal(hydration.requests[1].command.type,'restore','Restoring a server basket clears its previously selected membership');
    assert.equal(hydration.result.basket.snapshot.membership,null);
    assert.equal(hydration.result.items[0].title,'Real camera');
    assert.equal(hydration.result.items[0].total,90);
    assert.equal(hydration.visible,0,'A preview of remote hydration does not overwrite the existing basket');
    const staleHydration = await browser.evaluate(`(async()=>{
      const line={key:'server-line',listingId:'camera',start:'2030-11-06',end:'2030-11-08',pickupTime:'10:00',returnTime:'18:00'};
      let reads=0;const previous=window.fetch;window.fetch=async()=>new Response(JSON.stringify({revision:++reads,fingerprint:String(reads),snapshot:{items:[line],promo:null,membership:null}}),{status:200,headers:{'Content-Type':'application/json'}});
      try {await window.cart.loadVersionedBasket('fixture-capability');return 'accepted';}catch(error){return error.message;}finally{window.fetch=previous;}
    })()`);
    assert.match(staleHydration,/changed while refreshing/,'A concurrent server revision invalidates hydrated prices');
    assert.equal(await browser.evaluate('window.cart.items.length'),0,'A stale hydration never overwrites the local basket');
    await browser.evaluate("window.cart.setPromo(null);window.fixtureAccount={token:'member-token',me:{_id:'member'},loading:false};window.cart.setPromo(null)");
    for(let attempt=0;attempt<100&&await browser.evaluate('window.cart.checkoutScope')!=='account:member';attempt++)await wait(30);
    const accountMutation=await browser.evaluate(`(async()=>{
      let row={revision:0,fingerprint:'empty',snapshot:{items:[],promo:null,membership:null}};
      window.fixtureMutation=async(ref,args)=>{
        if(ref==='accountBasketSnapshot.read')return row;
        if(ref==='accountBasketSnapshot.execute'){
          if(args.expectedRevision!==row.revision)throw Error('stale');
          const snapshot=args.command.type==='bootstrap'?args.command.snapshot:{...row.snapshot,items:[...row.snapshot.items,args.command.line]};
          row={revision:row.revision+1,fingerprint:'revision-'+(row.revision+1),snapshot};return row;
        }
        return {};
      };
      try {
        const prepared=await window.cart.prepareVersionedBasket();
        const line={key:'member-line',listingId:'camera',start:'2030-11-06',end:'2030-11-08',pickupTime:'10:00',returnTime:'18:00'};
        const result=await window.cart.executeVersionedBasket(prepared.capability,prepared.basket.revision,'member-add-000001',{type:'add',line});
        return {result,visible:window.cart.items.length};
      } finally {delete window.fixtureMutation;}
    })()`);
    assert.equal(accountMutation.result.items[0].title,'Real camera','Signed-in provider uses the account-backed mutation and catalog quote');
    assert.equal(accountMutation.visible,0,'Account preview does not overwrite the live legacy basket');
    await browser.evaluate(`window.fixtureAccount={token:null,me:null,loading:false};window.cart.setPromo('SWITCH')`);for(let attempt=0;attempt<100&&await browser.evaluate(`window.cart.checkoutScope`)!=='guest';attempt++)await wait(30);
    await browser.evaluate(`window.cart.replace([{key:'guest-line',listingId:'camera',slug:'camera',title:'camera',heroImage:null,start:'2030-11-06',end:'2030-11-08',days:3,perDay:30,total:90,deposit:50}])`);for(let attempt=0;attempt<100&&await browser.evaluate(`window.cart.items.length`)!==1;attempt++)await wait(30);
    await browser.evaluate(`window.fixtureAccount={token:'other-member',me:{_id:'other-member'},loading:false};window.cart.setPromo('SWITCH2')`);for(let attempt=0;attempt<100&&await browser.evaluate(`window.cart.checkoutScope`)!=='account:other-member';attempt++)await wait(30);
    const transfer=await browser.evaluate(`window.cart.prepareVersionedBasket().then(()=>null,error=>error.message)`);assert.match(transfer,/guest basket is not transferred automatically/i,'a login cannot silently transfer or replace the guest basket');assert.equal(await browser.evaluate(`window.cart.items[0]?.key`),'guest-line','the guest line remains visible and unchanged');
    await browser.evaluate(`(()=>{window.originalStorageSet=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='dbc_membership_selection_v1')throw new DOMException('Storage is unavailable','QuotaExceededError');return window.originalStorageSet.call(this,key,value)};window.cart.setMembership({tier:'studio',intro:'none',termsAccepted:true})})()`);for(let attempt=0;attempt<100&&!await browser.evaluate(`window.cart?.recoveryError||!document.querySelector('#ready')`);attempt++)await wait(30);assert.equal(await browser.evaluate(`!!document.querySelector('#ready')`),true,'a blocked membership storage write must not crash the basket UI');assert.match(await browser.evaluate(`window.cart.recoveryError`),/could not be saved/i,'a blocked membership storage write is visible');await browser.evaluate(`Storage.prototype.setItem=window.originalStorageSet`);
    const promoFailure=await browser.evaluate(`(()=>{Storage.prototype.setItem=function(key,value){if(key==='dbc_promo_v1')throw new DOMException('Storage is unavailable','QuotaExceededError');return window.originalStorageSet.call(this,key,value)};try{window.cart.setPromo('TEST');return null}catch(error){return error.message}finally{Storage.prototype.setItem=window.originalStorageSet}})()`);assert.equal(promoFailure,null,'a blocked promo write does not throw into the checkout UI');for(let attempt=0;attempt<100&&!await browser.evaluate(`window.cart.recoveryError?.includes('promo code')`);attempt++)await wait(30);assert.match(await browser.evaluate('window.cart.recoveryError'),/promo code.*could not be saved/i);
    const replaceFailure=await browser.evaluate(`(()=>{const original=Storage.prototype.removeItem;Storage.prototype.removeItem=function(key){if(key==='dbc_promo_v1')throw new DOMException('Storage is unavailable','SecurityError');return original.call(this,key)};try{window.cart.replace(window.cart.items);return null}catch(error){return error.message}finally{Storage.prototype.removeItem=original}})()`);assert.equal(replaceFailure,null,'replacing a basket must not throw after partially applying it when promo storage is blocked');
    await browser.evaluate(`window.cart.setPromo('RESTORED')`);for(let attempt=0;attempt<100&&await browser.evaluate(`window.promo.draft`)!=='RESTORED';attempt++)await wait(30);assert.equal(await browser.evaluate(`window.promo.draft`),'RESTORED','the basket promo field follows a restored or externally changed applied code');
    await browser.evaluate(`(()=>{${setup}window.cart.replace([item('shared-dates','camera')])})()`);
    const checkoutTab=await connect();
    try {
      await checkoutTab.cmd("Page.enable");
      await checkoutTab.cmd("Runtime.enable");
      await checkoutTab.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for(let attempt=0;attempt<100&&!await checkoutTab.evaluate("window.cart?.hydrated");attempt++)await wait(30);
      assert.equal(await checkoutTab.evaluate("window.cart.items[0]?.end"),"2030-11-08");
      await checkoutTab.evaluate(`(() => {
        window.displayedKit = window.cart.items;
        window.sharedBasketWrites = 0;
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function(key, value) {
          if (key === 'dbc_cart_v1') window.sharedBasketWrites++;
          return setItem.call(this, key, value);
        };
      })()`);
      await browser.evaluate(`window.cart.updateDatesAsync('shared-dates','2030-11-06','2030-11-10',350)`);
      for(let attempt=0;attempt<30&&await checkoutTab.evaluate("window.cart.items[0]?.end")!=="2030-11-10";attempt++)await wait(30);
      assert.equal(await checkoutTab.evaluate("window.cart.items[0]?.end"),"2030-11-10","An already-open checkout tab sees a changed rental period");
      assert.equal(await checkoutTab.evaluate("window.sharedBasketWrites"),0,"Incoming storage changes never echo a basket write");
      assert.equal(await checkoutTab.evaluate("window.cart.checkoutBasketIsCurrent(window.displayedKit)"),false,"A payment handler holding the old dates cannot submit");
      assert.equal(await checkoutTab.evaluate("window.cart.checkoutBasketIsCurrent(window.cart.items)"),true,"The refreshed dates can be reviewed and submitted");
      const lateEvent = await checkoutTab.evaluate(`(async () => {
        const key = 'dbc_cart_v1';
        const earlier = localStorage.getItem(key);
        await window.cart.updateDatesAsync(window.cart.items[0].key,'2030-11-06','2030-11-11',400);
        window.dispatchEvent(new StorageEvent('storage',{key, newValue:earlier, storageArea:localStorage}));
        return JSON.parse(localStorage.getItem(key))[0].end;
      })()`);
      assert.equal(lateEvent,"2030-11-11","An older queued event cannot undo the latest same-tab edit");
      for(let attempt=0;attempt<30&&await browser.evaluate("window.cart.items[0]?.end")!=="2030-11-11";attempt++)await wait(30);
      assert.equal(await browser.evaluate("window.cart.items[0]?.end"),"2030-11-11","Date synchronization works in both directions");
      const paidReturn = await browser.evaluate(`(async () => {
        const key = 'dbc_cart_v1';
        const oldCheckout = window.paymentFingerprint();
        const laterBasket = JSON.parse(localStorage.getItem(key));
        laterBasket[0].end = '2030-11-12';
        localStorage.setItem(key,JSON.stringify(laterBasket));
        const cleared = await window.cart.clearIfCheckoutFingerprintAsync(oldCheckout,()=>true,'cs_older');
        return {cleared, end:JSON.parse(localStorage.getItem(key))[0]?.end};
      })()`);
      assert.deepEqual(paidReturn,{cleared:false,end:"2030-11-12"},"A delayed old payment return cannot clear a newer basket before its storage event arrives");
    } finally { checkoutTab.close(); }
    console.log("PASS real CartProvider: same-tick same-size replacement rejects stale shared and individual time quotes, and remote date edits reach an open tab.");
  } finally {
    if (secondBrowser) secondBrowser.close(); if (browser) browser.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
