const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+'\nreturn connect;')(require);
const root=path.resolve(__dirname,'..'),profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-hydration-'));
const {load}=require('./lib/rentalTestHarness.cjs');
const {applySharedTimePair}=load('shared/checkoutTimeSelection.ts');
const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore',detached:true});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{let browser,secondBrowser,server;try{
  const port=await new Promise((resolve,reject)=>{const listener=net.createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const value=listener.address().port;listener.close(()=>resolve(value));});});
  const base=`http://127.0.0.1:${port}`;let output='';
  server=spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'dev','--webpack','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...process.env,NEXT_PUBLIC_CONVEX_URL:'http://127.0.0.1:65530',NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe']});
  server.stdout.on('data',chunk=>output+=chunk);server.stderr.on('data',chunk=>output+=chunk);
  let html;for(let attempt=0;attempt<300;attempt++){if(server.exitCode!==null)throw Error(`Checkout server exited: ${output.slice(-1500)}`);try{const response=await fetch(`${base}/checkout`,{signal:AbortSignal.timeout(1000)});if(response.ok){html=await response.text();break}}catch{}await wait(200)}
  assert(html,'Checkout server did not start');const main=html.match(/<main\b[^>]*>[\s\S]*?<\/main>/)?.[0]??'';assert.match(main,/Loading your kit/,'The actual server render must not call an unhydrated basket empty');assert.doesNotMatch(main,/Your kit is empty/);
  for(let attempt=0;attempt<100&&!fs.existsSync(path.join(profile,'DevToolsActivePort'));attempt++)await wait(100);
  process.env.DBC_CDP_URL=`http://127.0.0.1:${fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}`;
  browser=await connect();const errors=[];browser.on(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);if(event.method==='Runtime.consoleAPICalled'&&event.params.type==='error')errors.push(event.params.args.map(arg=>arg.value||arg.description).join(' '));});await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Network.enable');await browser.cmd('Network.setBlockedURLs',{urls:['https://*','wss://*']});
  const until=async(expression,label)=>{for(let attempt=0;attempt<150;attempt++){if(await browser.evaluate(expression))return;await wait(200)}throw Error(label)};
  await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.origin===${JSON.stringify(base)}&&location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Site origin did not load');
  const lines=[{key:'hydrate-test',listingId:'fixture',slug:'camera',title:'Hydrated camera',start:'2030-01-01',end:'2030-01-03',pickupTime:'10:00',returnTime:'18:00',days:3,qty:1,perDay:50,total:150}];
  await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(lines))})`);
  await browser.cmd('Page.navigate',{url:`${base}/checkout`});try{await until(`document.body?.innerText.includes('Hydrated camera')`,'Saved basket did not hydrate')}catch(error){const diagnostic=await browser.evaluate(`({url:location.href,storage:localStorage.getItem('dbc_cart_v1'),text:document.body?.innerText.slice(0,900)})`);throw Error(`${error.message}: ${JSON.stringify(diagnostic)}, errors=${JSON.stringify(errors)}, server=${output.slice(-1500)}`)}
  assert.equal(await browser.evaluate(`document.body.innerText.includes('Your kit is empty')`),false);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled`),true,'An unavailable quote remains fail closed');
  await browser.evaluate(`localStorage.removeItem('dbc_cart_v1')`);await browser.cmd('Page.navigate',{url:`${base}/checkout`});
  await until(`document.body?.innerText.includes('Your kit is empty')`,'An actually empty hydrated basket should show the empty state');
  assert.equal(await browser.evaluate(`document.body.innerText.includes('Loading your kit')`),false);
  await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
  await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify([null,{}, {...lines[0],key:'bad-date',start:'2030-02-30'},...lines]))})`);
  await browser.cmd('Page.navigate',{url:`${base}/checkout`});await until(`document.body?.innerText.includes('Hydrated camera')`,'Malformed saved row must not erase the valid basket');
  assert.match(await browser.evaluate(`document.querySelector('[role="alert"]')?.innerText||''`),/Some saved items could not be restored/,'Partial recovery must be visible to the renter');
  await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='I’ve reviewed my basket').click()`);
  assert.equal(await browser.evaluate(`document.body.innerText.includes('Some saved items could not be restored.')`),false,'The renter can acknowledge reviewing the basket');
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')).find(row=>row?.key==='hydrate-test')?.total`),150,'Recovery preserves the saved amount; checkout still reprices authoritatively');
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_recovery_v1')).length`),4,'The original malformed basket remains available for recovery');
  await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
  const secondCorrupt=JSON.stringify([{},...lines]);
  await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(secondCorrupt)})`);
  await browser.cmd('Page.navigate',{url:`${base}/checkout`});await until(`document.body?.innerText.includes('Hydrated camera')`,'A later malformed basket keeps valid lines visible');
  assert.equal(await browser.evaluate(`document.body.innerText.includes('Some saved items could not be restored.')`),true,'A later malformed basket is never hidden by earlier acknowledgement');
  await wait(500);
  assert.equal(await browser.evaluate(`localStorage.getItem('dbc_cart_v1')`),secondCorrupt,'An existing different backup must not cause a second malformed basket to be overwritten');
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_recovery_v1')).length`),4,'The earlier backup is also preserved');
  await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
  const missingKey={...lines[0],listingId:'legacy-fixture',title:'Legacy lens',start:'2030-01-01T23:00:00-02:00',end:'2030-01-03T23:00:00-02:00'};delete missingKey.key;
  const longLine={...lines[0],key:'long-rental',listingId:'long-fixture',title:'Long rental',start:'2030-01-01',end:'2031-01-01',days:366};
  await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify([missingKey,longLine,...lines]))})`);
  await browser.cmd('Page.navigate',{url:`${base}/checkout`});await until(`document.body?.innerText.includes('Legacy lens')`,'A legacy basket line without a key must remain available');
  await until(`JSON.parse(localStorage.getItem('dbc_cart_v1')||'[]').some(row=>row.title==='Legacy lens'&&typeof row.key==='string'&&row.key.length>0)`,'A unique key should be restored for a legacy line');
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')).find(row=>row.title==='Legacy lens').total`),150,'Restoring a key must not change the saved price');
  const restored=await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))`),legacy=restored.find(row=>row.title==='Legacy lens');
  assert.equal(legacy.start,'2030-01-01','Restoring an ISO datetime preserves the rental calendar date selected before its timezone offset');
  assert.equal(legacy.end,'2030-01-03');
  assert.equal(applySharedTimePair([legacy],[legacy.total],'10:00','18:00')[0].pickupTime,'10:00','A restored historical ISO line supports actual shared-time selection');
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')).find(row=>row.title==='Long rental')?.days`),366,'The supported 365-day span retains its inclusive 366-day date-only rate');
  await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
  const malformedMembershipBasket=[{...lines[0]}];delete malformedMembershipBasket[0].key;const malformedMembershipRaw=JSON.stringify(malformedMembershipBasket);
  await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(malformedMembershipRaw)});localStorage.setItem('dbc_membership_selection_v1','{broken')`);
  const injection=await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{const save=Storage.prototype.setItem;window.__basketWrites=0;Storage.prototype.setItem=function(key,value){if(key==='dbc_cart_v1'){window.__basketWrites++;if(location.search.includes('failstorage=1'))throw new DOMException('Storage full','QuotaExceededError')}return save.call(this,key,value)}})()`});
  await browser.cmd('Page.navigate',{url:`${base}/checkout`});await until(`document.body?.innerText.includes('Hydrated camera')&&window.__basketWrites>0`,'Malformed membership must not prevent basket persistence');
  assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].total`),150,'A malformed membership preference cannot discard the valid basket');
  await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
  await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(malformedMembershipRaw)})`);
  await browser.cmd('Page.navigate',{url:`${base}/checkout?failstorage=1`});await until(`document.body?.innerText.includes('Hydrated camera')&&window.__basketWrites>0`,'Storage write failure must not crash checkout');
  assert.equal(await browser.evaluate(`localStorage.getItem('dbc_cart_v1')===${JSON.stringify(malformedMembershipRaw)}`),true,'A failed repair preserves the exact prior basket bytes');
  await browser.cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier:injection.identifier});
  await browser.evaluate(`localStorage.removeItem('dbc_membership_selection_v1')`);
  for(let iteration=0;iteration<10;iteration++){
    await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
    await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(lines))})`);
    await browser.cmd('Page.navigate',{url:`${base}/checkout`});
    try{await until(`document.body?.innerText.includes('Hydrated camera')`,`Basket lost on iteration ${iteration}`)}catch(error){const diagnostic=await browser.evaluate(`({url:location.href,storage:localStorage.getItem('dbc_cart_v1'),text:document.body?.innerText.slice(0,600)})`);throw Error(`${error.message}: ${JSON.stringify(diagnostic)}`)}
    assert.equal(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')||'[]').length`),1,`Hydrated basket persists on iteration ${iteration}`);
  }
  if(process.env.DBC_REPRO_CART_RACE==='1'){
    await browser.cmd('Page.navigate',{url:`${base}/robots.txt`});await until(`location.pathname==='/robots.txt'&&document.readyState==='complete'`,'Seed page did not load');
    const twoLines=[...lines,{...lines[0],key:'second-item',listingId:'second-fixture',title:'Second lens'}];
    await browser.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(twoLines))})`);
    await browser.cmd('Page.navigate',{url:`${base}/checkout`});await until(`document.body?.innerText.includes('Second lens')`,'First tab did not load both items');
    secondBrowser=await connect(`${base}/checkout`);await secondBrowser.cmd('Runtime.enable');await secondBrowser.cmd('Page.enable');
    for(let attempt=0;attempt<150;attempt++){if(await secondBrowser.evaluate(`document.body?.innerText.includes('Second lens')`))break;await wait(200)}
    assert.equal(await secondBrowser.evaluate(`document.body?.innerText.includes('Second lens')`),true,'Second tab must load both items');
    await browser.evaluate(`document.querySelector('[aria-label="Open kit"]').click()`);
    await until(`document.querySelectorAll('[aria-label="Remove"]').length===2`,'First tab basket controls did not open');
    await browser.evaluate(`document.querySelectorAll('[aria-label="Remove"]')[0].click()`);
    await until(`JSON.parse(localStorage.getItem('dbc_cart_v1')||'[]').length===1`,'First tab removal did not persist');
    await secondBrowser.evaluate(`document.querySelector('[aria-label="Open kit"]').click()`);
    for(let attempt=0;attempt<150;attempt++){if(await secondBrowser.evaluate(`document.querySelectorAll('[aria-label="Remove"]').length===2`))break;await wait(200)}
    assert.equal(await secondBrowser.evaluate(`document.querySelectorAll('[aria-label="Remove"]').length`),2,'Second tab basket controls must open with its stale snapshot');
    await secondBrowser.evaluate(`document.querySelectorAll('[aria-label="Remove"]')[1].click()`);
    await wait(500);
    assert.deepEqual(await browser.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')||'[]').map(row=>row.title)`),[],'A stale tab must not resurrect an item removed in another tab');
  }
  console.log('PASS actual checkout hydration: server loading, restored basket, empty basket and unavailable-quote gate');
}finally{if(secondBrowser)try{await secondBrowser.close()}catch{};if(browser)try{await browser.close()}catch{};if(server){server.kill('SIGTERM');await Promise.race([new Promise(resolve=>server.once('exit',resolve)),wait(3000)]);}try{process.kill(-chrome.pid,'SIGTERM')}catch{}await Promise.race([new Promise(resolve=>chrome.once('exit',resolve)),wait(3000)]);await wait(300);fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200});}})().catch(error=>{console.error(error);process.exitCode=1;});
