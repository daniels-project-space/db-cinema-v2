const assert = require('node:assert/strict');
const fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), esbuild = require('esbuild');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..'), directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-notification-guide-'));
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, chrome, browser;
async function main() {
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{RenterNotificationBell}from'./src/components/account/RenterNotificationBell';const root=createRoot(document.getElementById('root'));window.__renderAccount=(accountId)=>root.render(<main><h1>Account workspace</h1><RenterNotificationBell token={'synthetic-'+accountId} accountId={accountId} chatOpen/><p>Messages remain available</p></main>);window.__renderAccount('account-a');`;
  const mocks = { 'convex/react': `export const useQuery=(_query,args)=>{if(location.search.includes('error=1')&&args!=='skip'&&!args?.readAttempt)throw Error('synthetic device query failure');if(args!=='skip'&&!args?.readAttempt&&((location.search.includes('device-silent=1')&&!args?.endpoint)||(location.search.includes('endpoint-silent=1')&&!!args?.endpoint)))return undefined;return location.search.includes('setup=1')?{configured:true,enabled:true,publicKey:'AQ',endpointMatches:!!args?.endpoint,messagesEnabled:true,bookingEnabled:true}:location.search.includes('active=1')?{configured:true,enabled:true,publicKey:'AQ',endpointMatches:!!args?.endpoint&&(!location.search.includes('mismatch=1')||!!window.__reconnected),messagesEnabled:!location.search.includes('messages=off'),bookingEnabled:!location.search.includes('booking=off')}:{configured:false};};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([name,{query,args}])=>{try{return [name,useQuery(query,args)]}catch(error){return [name,error]}}));export const useMutation=()=>async(args)=>{if(args?.endpoint){window.__subscribeArguments=args;if(window.__stallEnableReceipt)return new Promise(resolve=>{window.__finishStalledEnableReceipt=resolve});if(window.__missingEnableReceipt)return {};window.__reconnected=true;return {enabled:true};}if(args?.messagesEnabled!==undefined||args?.bookingEnabled!==undefined){(window.__preferenceCalls??=[]).push(args);if(window.__holdPreference)return await new Promise(resolve=>window.__finishPreference=resolve);}else if(!args?.endpoint){(window.__disableCalls??=[]).push(args);if(window.__holdDisable)return new Promise(resolve=>{window.__finishDisable=resolve});}};`, '@cvx/_generated/api': `export const api=new Proxy({},{get:()=>new Proxy({},{get:()=>''})});` };
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, outdir: path.join(directory, 'out'), platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'fixtures', setup(build) { build.onResolve({ filter: /.*/ }, args => mocks[args.path] ? { path: args.path, namespace: 'fixture' } : undefined); build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: mocks[args.path] })); } }] });
  server = http.createServer((request, response) => { if (request.url === '/bundle.js' || request.url === '/style.css') { const css = request.url === '/style.css'; response.setHeader('content-type', css ? 'text/css' : 'text/javascript'); response.end(bundle.outputFiles.find(file => file.path.endsWith(css ? '.css' : '.js')).text); return; } response.setHeader('content-type', 'text/html'); response.end('<meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;background:#111;color:#eee;font-family:Arial,sans-serif}button{font:inherit;cursor:pointer}#root{position:absolute;right:24px;top:20px}</style><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = path.join(directory, 'chrome');
  chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; } catch { await sleep(100); } }
  assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; browser = await connect(); await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable'); await browser.cmd('Network.enable');
  await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source:"Object.defineProperty(navigator, 'onLine', {configurable:true,value:true})"});
  await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source:"if(location.search.includes('active=1')||location.search.includes('setup=1')) {\n  const setup=location.search.includes('setup=1');\n  const denied=location.search.includes('denied=1');\n  window.__notificationEvents=[];\n  window.__stallSubscription=location.search.includes('stall-subscription=1');\n  window.__stallPermission=location.search.includes('stall-permission=1');\n  window.__stallPushSubscribe=location.search.includes('stall-subscribe=1');\n  if(window.__stallPermission||window.__stallPushSubscribe){const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===45000?150:delay,...args);}\n  if(window.__stallSubscription){const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===15000?150:delay,...args);}\n  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{\n    register:async()=>Object.assign(new EventTarget(),{active:Object.assign(new EventTarget(),{state:'activated'}),pushManager:{\n      getSubscription:async()=>{if(window.__stallSubscription)return new Promise(resolve=>{window.__finishStalledRead=resolve});if(window.__subscriptionReadFailed)throw Error('Synthetic push manager failure');const endpoint=window.__subscriptionEndpoint??'https://push.example.invalid';if(window.__createdSubscription&&!window.__subscriptionMissing)return window.__createdSubscription;return setup||window.__subscriptionMissing?null:{endpoint,options:{applicationServerKey:new Uint8Array([1]).buffer},toJSON:()=>({endpoint,keys:{p256dh:'synthetic-key',auth:'synthetic-auth'}})}},\n      subscribe:async()=>{window.__notificationEvents.push('subscribe');if(window.__stallPushSubscribe)return new Promise(resolve=>{window.__finishStalledSubscribe=resolve});return window.__createdSubscription={endpoint:'https://push.example.invalid',options:{applicationServerKey:new Uint8Array([1]).buffer},toJSON:()=>({endpoint:'https://push.example.invalid',keys:{p256dh:'synthetic-key',auth:'synthetic-auth'}}),unsubscribe:async()=>true}}\n    }})\n  }});\n  window.PushManager=function(){};\n  window.Notification=function(){};\n  window.__notificationPermission=setup?(denied?'denied':'default'):'granted';\n  Object.defineProperty(window.Notification,'permission',{configurable:true,get:()=>window.__notificationPermission});\n  window.Notification.requestPermission=async()=>{window.__notificationEvents.push('permission');if(window.__stallPermission)return new Promise(resolve=>{window.__finishStalledPermission=resolve});window.__notificationPermission='granted';if(location.search.includes('permission-return=1')){document.dispatchEvent(new Event('visibilitychange'));await new Promise(resolve=>setTimeout(resolve,40))}return'granted'};\n}"});
  if (process.env.DBC_NOTIFICATION_STORAGE_RETRY_ONLY === '1') {
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('storage-retry=1')){
      const get=Storage.prototype.getItem;
      const set=Storage.prototype.setItem;
      window.__storageBlocked=true;
      if(location.search.includes('existing=1'))set.call(localStorage,'dbc_renter_push_device','existing-device-fixture');
      else localStorage.removeItem('dbc_renter_push_device');
      Storage.prototype.getItem=function(key){
        if(this===localStorage&&key==='dbc_renter_push_device'&&window.__storageBlocked&&location.search.includes('existing=1'))throw new DOMException('Storage blocked','SecurityError');
        return get.call(this,key);
      };
      Storage.prototype.setItem=function(key,value){
        if(this===localStorage&&key==='dbc_renter_push_device'&&window.__storageBlocked)throw new DOMException('Storage blocked','SecurityError');
        return set.call(this,key,value);
      };
      window.__deviceKey=()=>get.call(localStorage,'dbc_renter_push_device');
    }`});
    for (const [width,existing] of [[320,true],[1280,false]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1&storage-retry=1${existing?'&existing=1':''}`});
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
      await browser.evaluate(`window.addEventListener('dbc:renter-notification-status',event=>window.__deviceStatus=event.detail.status);
        window.dispatchEvent(new Event('dbc:request-renter-notification-status'));
        window.dispatchEvent(new Event('dbc:open-renter-notifications'))`);
      const retry=`[...document.querySelectorAll('section button')].find(button=>button.textContent==='Check storage again')`;
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${retry})`);attempt++)await sleep(30);
      assert.equal(await browser.evaluate('window.__deviceStatus'),'unavailable');
      assert.equal(await browser.evaluate(`document.querySelector('section').textContent.includes('Reconnect notifications')`),false);
      await browser.evaluate(`(${retry}).focus();(${retry}).click()`);
      assert.equal(await browser.evaluate(`document.activeElement===(${retry})`),true,'An unsuccessful retry keeps keyboard focus');
      if(width===320&&process.env.DBC_NOTIFICATION_STORAGE_SCREENSHOT){
        const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(process.env.DBC_NOTIFICATION_STORAGE_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
      }
      await browser.evaluate(`window.__storageBlocked=false;(${retry}).click()`);
      const reconnect=`[...document.querySelectorAll('section button')].find(button=>button.textContent==='Reconnect notifications'&&!button.disabled)`;
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${reconnect})`);attempt++)await sleep(30);
      assert.equal(await browser.evaluate(`!!(${reconnect})`),true,'Restoring storage brings back the action without reloading');
      assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('section')`),true,'Successful retry leaves focus in settings');
      const key=await browser.evaluate('window.__deviceKey()');
      if(existing)assert.equal(key,'existing-device-fixture');
      else assert.match(key,/^[a-f0-9-]{36}$/);
      assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Checking storage does not ask permission or subscribe');
      assert.equal(await browser.evaluate('window.__subscribeArguments'),undefined);
    }
    console.log('PASS renter notification settings recover from blocked device-key reads and writes.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_PROMPT_FOCUS_ONLY === '1') {
    for (const [width,choice,moveFocus] of [[320,'denied',false],[1280,'granted',false],[390,'granted',true]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1&stall-permission=1`});
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
      await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
      const reconnect=`[...document.querySelectorAll('section button')].find(button=>button.textContent==='Reconnect notifications')`;
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${reconnect})&&!(${reconnect}).disabled`);attempt++)await sleep(30);
      await browser.evaluate(`(${reconnect}).focus()`);
      const enter={key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:"\r",unmodifiedText:"\r"};
      await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',...enter});
      await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',...enter});
      for(let attempt=0;attempt<8&&!await browser.evaluate('!!window.__finishStalledPermission');attempt++)await sleep(12);
      assert.equal(await browser.evaluate(`document.activeElement?.textContent`),'Enabling…','Keyboard focus stays on the pending permission action');
      if(moveFocus)await browser.evaluate(`document.querySelector('[aria-label="Close notification settings"]').focus()`);
      await browser.evaluate(`window.__notificationPermission=${JSON.stringify(choice)};window.__finishStalledPermission(${JSON.stringify(choice)})`);
      const target=moveFocus?'[aria-label="Close notification settings"]':choice==='denied'?'section h3[tabindex="-1"]':'section input[type="checkbox"]';
      for(let attempt=0;attempt<40&&!await browser.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(target)})`);attempt++)await sleep(30);
      assert.equal(await browser.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(target)})`),true,`Focus follows the result only while still on the action (${width}px, ${choice})`);
      assert.deepEqual(await browser.evaluate('window.__notificationEvents'),choice==='denied'?['permission']:['permission','subscribe']);
      if(width===320&&process.env.DBC_NOTIFICATION_PROMPT_FOCUS_SCREENSHOT){
        const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(process.env.DBC_NOTIFICATION_PROMPT_FOCUS_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
      }
    }
    console.log('PASS renter notification permission keeps keyboard focus through denial, success, and deliberate navigation.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_BROWSER_READ_ONLY === '1') {
    for (const width of [320,1280]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1&stall-subscription=1`});
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
      await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
      const retry=`[...document.querySelectorAll('section button')].find(button=>button.textContent==='Retry notification setup')`;
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${retry})`);attempt++)await sleep(30);
      assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/Could not check this device/);
      await browser.evaluate(`window.__stallSubscription=false;(${retry}).click()`);
      for(let attempt=0;attempt<80&&await browser.evaluate(`!!(${retry})`);attempt++)await sleep(30);
      assert.equal(await browser.evaluate(`!!(${retry})`),false);
      await browser.evaluate('window.__finishStalledRead(null)');
      assert.equal(await browser.evaluate('window.__subscribeArguments'),undefined);
      assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Recovering setup does not prompt or subscribe');
    }
    console.log('PASS renter browser setup recovers a hung subscription read at mobile and desktop widths without mutation.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_PERMISSION_TIMEOUT_ONLY === '1') {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1&stall-permission=1`});
    for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
    await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
    const enable=`[...document.querySelectorAll('section button')].find(button=>button.textContent.includes('Reconnect notifications'))`;
    for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${enable})&&!(${enable}).disabled`);attempt++)await sleep(30);
    await browser.evaluate(`(${enable}).click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent.includes('permission prompt did not respond')`);attempt++)await sleep(30);
    assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/permission prompt did not respond/);
    await browser.evaluate('window.__finishStalledPermission("granted")');
    assert.equal(await browser.evaluate('window.__subscribeArguments'),undefined);
    await browser.evaluate(`window.__stallPermission=false;(${enable}).click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate('!!window.__subscribeArguments');attempt++)await sleep(30);
    assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission','permission','subscribe']);
    console.log('PASS renter permission timeout recovers without accepting a late permission result.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_RECONNECT_READ_ONLY === '1') {
    for (const width of [320,1280]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1`});
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
      await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
      const reconnect=`[...document.querySelectorAll('section button')].find(button=>button.textContent==='Reconnect notifications')`;
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${reconnect})&&!(${reconnect}).disabled`);attempt++)await sleep(30);
      await browser.evaluate(`(()=>{
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args);
        window.__stallSubscription=true;
        (${reconnect}).click();
      })()`);
      for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent.includes('browser subscription')`);attempt++)await sleep(30);
      assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/Couldn’t check your browser subscription/);
      assert.equal(await browser.evaluate(`(${reconnect}).disabled`),false);
      if(width===320&&process.env.DBC_NOTIFICATION_RECONNECT_SCREENSHOT){
        const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(process.env.DBC_NOTIFICATION_RECONNECT_SCREENSHOT,Buffer.from(screenshot.data,'base64'));
      }
      await browser.evaluate(`window.__finishStalledRead({
        endpoint:'https://push.example.invalid/old',
        options:{applicationServerKey:new Uint8Array([9]).buffer},
        unsubscribe:async()=>{window.__notificationEvents.push('unsubscribe');return true;}
      })`);
      assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission'],'The expired read cannot revoke the replaced subscription');
      assert.equal(await browser.evaluate('window.__subscribeArguments'),undefined);
      await browser.evaluate(`window.__stallSubscription=false;(${reconnect}).click()`);
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!window.__subscribeArguments');attempt++)await sleep(30);
      assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission','subscribe'],'Retry releases the queue and uses the existing permission');
      assert.equal(await browser.evaluate('window.__subscribeArguments.endpoint'),'https://push.example.invalid');
    }
    console.log('PASS renter reconnect recovers a stalled browser subscription lookup at mobile and desktop widths.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_SUBSCRIBE_TIMEOUT_ONLY === '1') {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1&stall-subscribe=1`});
    for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
    await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
    const enable=`[...document.querySelectorAll('section button')].find(button=>button.textContent.includes('Reconnect notifications'))`;
    for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${enable})&&!(${enable}).disabled`);attempt++)await sleep(30);
    await browser.evaluate(`(${enable}).click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent.includes('push service did not respond')`);attempt++)await sleep(30);
    assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/push service did not respond/);
    await browser.evaluate('window.__finishStalledSubscribe({toJSON:()=>({endpoint:"https://push.example.invalid/stale",keys:{p256dh:"old",auth:"old"}})})');
    assert.equal(await browser.evaluate('window.__subscribeArguments'),undefined,"A late browser subscription does not write server settings");
    await browser.evaluate(`window.__stallPushSubscribe=false;(${enable}).click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate('!!window.__subscribeArguments');attempt++)await sleep(30);
    assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission','subscribe','subscribe']);
    assert.equal(await browser.evaluate('window.__subscribeArguments.endpoint'),'https://push.example.invalid');
    console.log('PASS renter subscription timeout retries without asking for permission again or saving a late result.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_SERVER_SAVE_ONLY === '1') {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1`});
    for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
    await browser.evaluate(`window.__stallEnableReceipt=true;const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===45000?100:delay,...args);window.dispatchEvent(new Event('dbc:open-renter-notifications'))`);
    const enable=`[...document.querySelectorAll('section button')].find(button=>button.textContent.includes('Reconnect notifications'))`;
    for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${enable})&&!(${enable}).disabled`);attempt++)await sleep(30);
    await browser.evaluate(`(${enable}).click()`);
    for(let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent.includes('confirm notifications')`);attempt++)await sleep(30);
    const originalSubscription=await browser.evaluate('window.__subscribeArguments');
    assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/couldn’t confirm/i);
    await browser.evaluate('window.__finishStalledEnableReceipt({enabled:true})');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid=renter-notification-toggle]').dataset.enabled`),'false');
    await browser.evaluate(`window.__stallEnableReceipt=false;(${enable}).click()`);
    for(let attempt=0;attempt<80&&await browser.evaluate(`document.querySelector('[data-testid=renter-notification-toggle]').dataset.enabled`)!=='true';attempt++)await sleep(30);
    assert.deepEqual(await browser.evaluate('window.__subscribeArguments'),originalSubscription);
    assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission','subscribe']);
    console.log('PASS renter server subscription timeout reuses the same browser subscription and requires a fresh receipt.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_RECEIPT_ONLY === '1') {
    for (const width of [320,1280]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?setup=1&width=${width}`});
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(30);
      await browser.evaluate('window.__missingEnableReceipt=true;window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
      const enable=`[...document.querySelectorAll('section button')].find(button=>button.textContent.includes('Reconnect notifications'))`;
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${enable})&&!(${enable}).disabled`);attempt++)await sleep(30);
      await browser.evaluate(`(${enable}).click()`);
      for(let attempt=0;attempt<80&&!await browser.evaluate('!!window.__subscribeArguments');attempt++)await sleep(30);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'false','No active notification state without a confirmed server subscription');
      assert.match(await browser.evaluate(`document.querySelector('section [role="alert"]')?.textContent??''`),/couldn’t confirm.*notification/i);
      const originalEndpoint=await browser.evaluate('window.__subscribeArguments.endpoint');
      await browser.evaluate(`window.__missingEnableReceipt=false;(${enable}).click()`);
      for(let attempt=0;attempt<80&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`)!=='true';attempt++)await sleep(30);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'true');
      assert.equal(await browser.evaluate('window.__subscribeArguments.endpoint'),originalEndpoint);
      assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission','subscribe'],'Retry reuses the already permitted browser subscription');
    }
    console.log('PASS renter notification setup verifies the server receipt and retries the same subscription.');
    return;
  }
  async function inspect(userAgent) {
    await browser.cmd('Network.setUserAgentOverride', { userAgent }); await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('!!document.querySelector("button")'); attempt++) await sleep(50);
    await sleep(150); assert.equal(await browser.evaluate('!!document.querySelector("section")'),false,'Opening chat does not prematurely open settings');
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').getAttribute('aria-label')`),/open notification settings/i,'The closed bell announces the action it performs');
    assert.equal(await browser.evaluate(`(()=>{let status;const receive=event=>status=event.detail.status;window.addEventListener('dbc:renter-notification-status',receive);window.dispatchEvent(new Event('dbc:request-renter-notification-status'));window.removeEventListener('dbc:renter-notification-status',receive);return status})()`),'unavailable','An unconfigured notification backend is not presented as ready to enable');
    await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))'); await sleep(150);
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').getAttribute('aria-label')`),/close notification settings/i,'The open bell announces that it closes settings');
    return browser.evaluate('document.querySelector("section")?.textContent || ""');
  }
  if (process.env.DBC_NOTIFICATION_CLOSE_FOCUS_ONLY === '1') {
    for (const width of [320,1280]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?close-focus=${width}`});
      for (let attempt=0;attempt<80&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++) await sleep(30);
      await browser.evaluate(`(() => {
        const origin=document.createElement('button');origin.id='chat-alert-invitation';origin.textContent='Set up chat alerts';
        origin.onclick=()=>window.dispatchEvent(new Event('dbc:open-renter-notifications'));
        document.querySelector('main').append(origin);origin.focus();origin.click();
      })()`);
      for (let attempt=0;attempt<80&&!await browser.evaluate(`document.activeElement?.id==='renter-notification-settings'`);attempt++) await sleep(30);
      assert.equal(await browser.evaluate(`document.activeElement?.id`),'renter-notification-settings');
      if(width===320) {
        await browser.evaluate(`document.querySelector('[aria-label="Close notification settings"]').click()`);
        assert.equal(await browser.evaluate(`document.activeElement?.id`),'chat-alert-invitation','Closing settings returns to the chat control that opened it');
      } else {
        await browser.evaluate(`document.querySelector('#chat-alert-invitation').remove()`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        assert.equal(await browser.evaluate(`document.activeElement?.dataset.testid`),'renter-notification-toggle','If the invitation disappears, Escape returns to the persistent settings bell');
      }
    }
    console.log('PASS notification settings return keyboard focus to the chat control or the persistent bell.');
    return;
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  const desktop = await inspect('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36');
  assert(!desktop.includes('Home Screen'), 'Desktop alerts do not require Home Screen installation');
  assert.equal(await browser.evaluate(`(()=>{const rect=document.querySelector('section').getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight})()`), true);
  fs.writeFileSync('/tmp/dbc-notification-popup-desktop.png', Buffer.from((await browser.cmd('Page.captureScreenshot', {format:'png'})).data,'base64'));
  const android = await inspect('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36');
  assert.match(android, /Optional: add to Home Screen/); assert.match(android, /Alerts work in your browser/);
  const installButton = `[...document.querySelectorAll('section button')].find(button=>button.textContent==='Add to Home Screen')`;
  await browser.evaluate(`(() => {
    const timer=window.setTimeout;
    window.setTimeout=(fn,delay,...args)=>timer(fn,delay===45000?200:delay,...args);
    window.__installCalls=0;
    window.__offerAndroidInstall=stall=>{
      const event=new Event('beforeinstallprompt',{cancelable:true});
      event.prompt=async()=>{window.__installCalls++};
      event.userChoice=stall ? new Promise(resolve=>{window.__finishAndroidInstall=resolve})
        : Promise.resolve({outcome:'accepted'});
      window.dispatchEvent(event);
    };
    window.__offerAndroidInstall(true);
  })()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`!!(${installButton})`);attempt++)await sleep(20);
  await browser.evaluate(`(${installButton}).focus();(${installButton}).click();(${installButton}).click()`);
  for(let attempt=0;attempt<40&&!await browser.evaluate(`document.querySelector('section [aria-label="More options"]')!==null`);attempt++)await sleep(25);
  assert.equal(await browser.evaluate('window.__installCalls'),1,'A one-use Android prompt cannot be opened twice');
  assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/⋮.*Add to Home Screen/);
  assert.equal(await browser.evaluate(`document.activeElement?.id`),'renter-notification-settings');
  await browser.evaluate(`window.__finishAndroidInstall({outcome:'dismissed'});window.__offerAndroidInstall(false)`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`!!(${installButton})`);attempt++)await sleep(20);
  await browser.evaluate(`(${installButton}).click();window.dispatchEvent(new Event('appinstalled'))`);
  for(let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('section').textContent.includes('Optional: add to Home Screen')`);attempt++)await sleep(20);
  assert.equal(await browser.evaluate('window.__installCalls'),2,'A fresh browser prompt remains usable');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('section').textContent`),/Optional: add to Home Screen|Couldn’t open the install prompt/);
  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  const iphone = await inspect('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1');
  assert.match(iphone, /Safari/); assert.match(iphone, /Add to Home Screen/); assert.match(iphone, /Allow/); assert.match(iphone, /iOS\/iPadOS 16\.4 or later/);
  assert.match(iphone, /Share.*Page Menu.*•••/);
  assert.doesNotMatch(iphone, /Alerts aren’t ready yet/,"The installation guide does not also show a generic setup status");
  assert.equal(await browser.evaluate(`[...document.querySelectorAll('section button')].some(button=>/Enable notifications|Reconnect notifications/.test(button.textContent))`),false,'The Safari tab shows installation steps before any permission action');
  assert.equal(await browser.evaluate(`(()=>{const rect=document.querySelector('section').getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight})()`), true, 'Mobile guide fits within the viewport and can scroll');
  fs.writeFileSync('/tmp/dbc-notification-popup-iphone.png', Buffer.from((await browser.cmd('Page.captureScreenshot', {format:'png'})).data,'base64'));
  const legacyIphone = await inspect('Mozilla/5.0 (iPhone; CPU iPhone OS 16_3_1 like Mac OS X) AppleWebKit/605.1.15 Version/16.3 Mobile Safari/604.1');
  assert.match(legacyIphone, /Chat alerts need iOS or iPadOS 16\.4 or later/);
  assert.doesNotMatch(legacyIphone, /Add to Home Screen|Enable notifications/);
  await inspect('Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 Version/16.4 Mobile Safari/604.1');
  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
  assert.equal(await browser.evaluate(`(()=>{const guide=document.querySelector('section ol');return !!guide&&guide.scrollWidth<=guide.clientWidth&&Array.from(guide.children).every(row=>row.scrollWidth<=row.clientWidth)})()`),true,'iPhone setup steps do not overflow at narrow widths');
  assert.equal(await browser.evaluate(`(()=>{const details=document.querySelector('section details');details.querySelector('summary').click();return details.open&&details.textContent.includes('Edit Actions')})()`),true,'Safari troubleshooting remains available on request');
  assert(await browser.evaluate(`document.querySelector('section details summary').getBoundingClientRect().height >= 44`),'The help row remains touch-sized at 320px');
  await browser.cmd('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36' });
  await browser.evaluate("localStorage.removeItem('dbc_chat_notification_offer:account-a')");
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?active=1'});
  let activeStatus;
  for(let attempt=0;attempt<100;attempt++){activeStatus=await browser.evaluate("(()=>{let status;const receive=event=>status=event.detail.status;window.addEventListener('dbc:renter-notification-status',receive);window.dispatchEvent(new Event('dbc:request-renter-notification-status'));window.removeEventListener('dbc:renter-notification-status',receive);return status})()");if(activeStatus==='active')break;await sleep(50);}
    assert.equal(activeStatus,'active','A connected, permitted subscription is accurately reported as active');
  await browser.evaluate(`window.__notificationPermission='denied';window.dispatchEvent(new Event('focus'))`);
  for(let attempt=0;attempt<100&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled!=='false'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'false','Returning from browser settings reflects revoked notification permission even if the tab stayed visible');
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-a')"), null, 'Previously active alerts do not prevent onboarding after permission is lost');
  await browser.evaluate(`window.__notificationPermission='granted';document.dispatchEvent(new Event('visibilitychange'))`);
  for(let attempt=0;attempt<100&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled!=='true'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'true','Returning after restoring permission rechecks the browser subscription');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Checking settings changes never requests permission or subscribes silently');
  await browser.evaluate(`window.__subscriptionMissing=true;document.dispatchEvent(new Event('visibilitychange'))`);
  for(let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled!=='false'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'false','Returning to the account detects an expired browser subscription even while permission remains granted');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').getAttribute('aria-label')`),/device not connected/i);
  await browser.evaluate(`window.__subscriptionMissing=false;window.__subscriptionEndpoint='https://push.example.invalid';document.dispatchEvent(new Event('visibilitychange'))`);
  for(let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled!=='true'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'true','A subscription restored by the browser becomes active after matching the account endpoint');
  await browser.evaluate(`window.__subscriptionReadFailed=true;window.dispatchEvent(new Event('pageshow'))`);
  for(let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled!=='false'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'false','A failed browser subscription check cannot keep the device marked connected');
  await browser.evaluate(`window.__subscriptionReadFailed=false;window.dispatchEvent(new Event('pageshow'))`);
  for(let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled!=='true'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'true','A successful recheck of the same endpoint recovers from the earlier failed read');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Subscription rechecks do not request permission or subscribe automatically');
  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  await sleep(100);
  assert.match(await browser.evaluate(`document.querySelector('section label').textContent`),/Gaffer and the team/,'The chat preference describes both AI and team replies');
  assert.equal(await browser.evaluate(`document.querySelectorAll('section label input')[1]?.checked`),true,'Booking browser alerts default on for an enabled device');
  assert.match(await browser.evaluate(`document.querySelector('section > p')?.textContent??''`),/rental reminders stay in chat/i,'Turning off browser alerts does not imply the in-chat reminders stop');
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-a')"),null,'Successful setup does not persist an explicit dismissal');
  await browser.evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));`);
  await sleep(60);
  await browser.evaluate(`document.querySelector('section label input').click();[...document.querySelectorAll('section button')].find(button=>button.textContent==='Turn off on this device').click()`);
  assert.equal(await browser.evaluate(`document.querySelectorAll('section label input:disabled').length`),2,'Saved notification settings stay visible while offline');
  assert.deepEqual(await browser.evaluate('window.__preferenceCalls??[]'),[],'Offline preference clicks do not start a mutation');
  assert.deepEqual(await browser.evaluate('window.__disableCalls??[]'),[],'Offline disable clicks do not start a mutation');
  fs.writeFileSync('/tmp/dbc-notification-settings-offline-320.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await browser.evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'));`);
  await sleep(60);
  assert.equal(await browser.evaluate(`document.querySelectorAll('section label input:disabled').length`),0,'Reconnection restores the same notification controls');
  if (process.env.DBC_NOTIFICATION_PREF_TIMEOUT_ONLY === '1') {
    await browser.evaluate(`const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===45000?100:delay,...args);window.__offerResets=[];window.addEventListener('dbc:chat-notification-offer-reset',event=>window.__offerResets.push(event.detail));window.__holdPreference=true;document.querySelector('section label input').click()`);
    for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent.includes('preference was saved')`);attempt++)await sleep(30);
    assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/Couldn’t confirm that this preference was saved/);
    assert.equal(await browser.evaluate(`document.querySelector('section label input').disabled`),false);
    await browser.evaluate('window.__finishPreference()');await sleep(20);
    assert.deepEqual(await browser.evaluate('window.__offerResets'),[],"A late preference reply cannot reset the chat invitation");
    await browser.evaluate(`window.__holdPreference=false;document.querySelector('section label input').click()`);await sleep(40);
    assert.deepEqual(await browser.evaluate('window.__preferenceCalls[1]'),await browser.evaluate('window.__preferenceCalls[0]'));
    assert.deepEqual(await browser.evaluate('window.__offerResets'),['account-a']);
    await browser.evaluate(`window.__holdDisable=true;[...document.querySelectorAll('section button')].find(button=>button.textContent==='Turn off on this device').click()`);
    for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent.includes('turned off')`);attempt++)await sleep(30);
    assert.match(await browser.evaluate(`document.querySelector('section [role=alert]')?.textContent`),/Couldn’t confirm that alerts were turned off/);
    await browser.evaluate('window.__finishDisable()');
    assert.deepEqual(await browser.evaluate('window.__offerResets'),['account-a'],"A late disable reply cannot reset the chat invitation");
    assert.equal(await browser.evaluate('window.__disableCalls.length'),1);
    console.log('PASS renter preference and disable timeouts restore controls and ignore late replies.');
    return;
  }
  if (process.env.DBC_NOTIFICATION_PERMISSION_BUSY_ONLY === '1') {
    await browser.evaluate(`window.__holdPreference=true;document.querySelector('section label input').click()`);
    for (let attempt=0;attempt<80&&!await browser.evaluate('!!window.__finishPreference');attempt++) await sleep(30);
    assert.equal(await browser.evaluate('!!window.__finishPreference'),true);
    await browser.evaluate(`window.__notificationPermission='denied';window.dispatchEvent(new Event('focus'));window.__finishPreference()`);
    for (let attempt=0;attempt<80&&await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`)!=='false';attempt++) await sleep(30);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'false',
      'A permission change observed during a save updates the device after that save finishes without another focus event');
    assert.match(await browser.evaluate(`document.querySelector('section').textContent`),/Allow alerts in settings/);
    assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Recovering permission state never prompts or subscribes automatically');
    console.log('PASS renter notification permission loss during a busy preference save refreshes as soon as the save settles.');
    return;
  }
  await browser.evaluate(`localStorage.setItem('dbc_chat_notification_offer:account-b','dismissed');window.__offerResets=[];window.addEventListener('dbc:chat-notification-offer-reset',event=>window.__offerResets.push(event.detail))`);
  await browser.evaluate(`window.__holdPreference=true;const inputs=document.querySelectorAll('section label input');inputs[0].click();inputs[1].click()`);await sleep(80);
  assert.equal(await browser.evaluate(`window.__preferenceCalls.length`),1,'Rapid preference changes cannot overlap while the first save is in flight');
  assert.equal(await browser.evaluate(`document.querySelectorAll('section label input')[1].disabled`),true,'The other preference remains disabled until the save finishes');
  await browser.evaluate(`window.__finishPreference()`);await sleep(80);
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-a')"),null,'Disabling chat replies clears the current account invitation dismissal after the save');
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-b')"),'dismissed','Disabling one account never resets another account');
  assert.deepEqual(await browser.evaluate('window.__offerResets'),['account-a'],'Only the affected account receives a reset event');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Disabling chat replies never prompts permission or subscribes');
  assert.equal(await browser.evaluate(`document.querySelectorAll('section label input')[1].disabled`),false,'Preferences unlock after the save');
  assert.deepEqual(await browser.evaluate(`Array.from(document.querySelectorAll('section label')).map(label=>{const rect=label.getBoundingClientRect();return {height:rect.height,left:rect.left,right:rect.right}}).map(rect=>rect.height>=44&&rect.left>=0&&rect.right<=innerWidth)`),[true,true],'Both notification preferences have usable, contained touch targets');
  assert.equal(await browser.evaluate(`(()=>{const input=document.querySelector('section label input');input.focus();return getComputedStyle(input.closest('label')).outlineStyle!=='none'})()`),true,'Keyboard focus remains visible on the preference row');
  fs.writeFileSync('/tmp/dbc-notification-preferences-320.png', Buffer.from((await browser.cmd('Page.captureScreenshot', {format:'png'})).data,'base64'));
  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  fs.writeFileSync('/tmp/dbc-notification-preferences-1280.png', Buffer.from((await browser.cmd('Page.captureScreenshot', {format:'png'})).data,'base64'));
  await sleep(100);
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-a')"),null,'The successful disable keeps the invitation available');
  await browser.evaluate(`localStorage.setItem('dbc_chat_notification_offer:account-a','dismissed');window.__offerResets=[];window.__finishPreference=null;window.__holdPreference=true;document.querySelector('section label input').click()`);
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.__finishPreference');attempt++)await sleep(50);
  await browser.evaluate(`window.__renderAccount('account-b')`);await sleep(100);await browser.evaluate(`window.__finishPreference()`);await sleep(100);
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-a')"),'dismissed','A stale completion after account switch cannot alter the previous account dismissal');
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-b')"),'dismissed','A stale completion cannot reset the new account dismissal');
  assert.deepEqual(await browser.evaluate('window.__offerResets'),[],'A stale completion cannot send a reset event to a different account');
  await browser.evaluate("localStorage.removeItem('dbc_chat_notification_offer:account-a')");
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?active=1&messages=off'});
  let chatStatus;
  for(let attempt=0;attempt<100;attempt++){chatStatus=await browser.evaluate("(()=>{let status;const receive=event=>status=event.detail.status;window.addEventListener('dbc:renter-notification-status',receive);window.dispatchEvent(new Event('dbc:request-renter-notification-status'));window.removeEventListener('dbc:renter-notification-status',receive);return status})()");if(chatStatus==='inactive')break;await sleep(50);}
  assert.equal(chatStatus,'inactive','A device with chat messages disabled still needs the chat invitation');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.getAttribute('aria-label')`),/chat alerts are off/i,'A connected device accurately reports disabled chat alerts');
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[role="status"]')`);attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('[role="status"]')?.textContent`),/Chat alerts are off.*Chat replies/,'The panel identifies the actual control for restoring chat alerts');
  assert.equal(await browser.evaluate(`document.querySelector('section label input')?.checked`),false,'The chat reply preference is actually off');
  await sleep(100);
  assert.equal(await browser.evaluate("localStorage.getItem('dbc_chat_notification_offer:account-a')"),null,'Connected booking alerts must not dismiss an invitation for disabled chat alerts');
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?active=1&mismatch=1'});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(50);
  await sleep(200);
  assert.equal(await browser.evaluate('document.querySelector("[data-testid=renter-notification-toggle]").dataset.enabled'),'false','A replacement browser endpoint is never shown as connected to an old subscription');
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  await sleep(100);
  assert.equal(await browser.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Reconnect notifications"))'),true,'A changed browser subscription offers reconnect instead of a false success');
  await browser.evaluate('Array.from(document.querySelectorAll("button")).find(button=>button.textContent.includes("Reconnect notifications")).click()');
  for(let attempt=0;attempt<100&&!await browser.evaluate('document.querySelector("[data-testid=renter-notification-toggle]").dataset.enabled==="true"');attempt++)await sleep(50);
  assert.equal(await browser.evaluate('document.querySelector("[data-testid=renter-notification-toggle]").dataset.enabled'),'true','Reconnect registers the current endpoint and only then shows alerts as active');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Reconnecting an existing permitted subscription does not prompt or subscribe again');
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?setup=1'});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await sleep(50);
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Reconnect"))');attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('section > p')?.textContent??''`),/Booking alerts start on when you enable this device/i,'Booking browser alerts are disclosed as on by default, while browser permission remains user controlled');
  const enableButton=await browser.evaluate('Array.from(document.querySelectorAll("button")).find(button=>/Reconnect notifications/.test(button.textContent))?.textContent');
  assert.equal(enableButton,'Reconnect notifications','A configured device with no browser subscription offers the real enable action');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Opening the chat notification invitation and setup never requests permission or subscribes automatically');
  await browser.evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));`);
  await sleep(60);
  await browser.evaluate(`[...document.querySelectorAll('section button')].find(button=>button.textContent==='Reconnect notifications').click()`);
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Offline setup cannot prompt the browser or subscribe');
  assert.match(await browser.evaluate(`document.querySelector('section').textContent`),/reconnect to change alerts/i);
  await browser.evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'));`);
  await sleep(60);
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Reconnection does not prompt without a new click');
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?setup=1&denied=1'});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await sleep(50);
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate('document.querySelector("section")?.textContent.includes("Allow alerts in settings")');attempt++)await sleep(50);
  assert.match(await browser.evaluate('document.querySelector("section [role=status]")?.textContent??""'),/Notifications are blocked/,'A denied browser permission explains how to recover');
  assert.equal(await browser.evaluate('Array.from(document.querySelectorAll("section button")).some(button=>/^(?:Enable|Reconnect) notifications$/.test(button.textContent))'),false,'The blocked state offers no misleading reconnect control');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'A denied permission never creates a push subscription or claims success');
  await browser.evaluate("window.__notificationPermission='granted';window.dispatchEvent(new Event('focus'))");
  for(let attempt=0;attempt<100&&!await browser.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent==="Reconnect notifications"&&!button.disabled)');attempt++)await sleep(50);
  assert.equal(await browser.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent==="Reconnect notifications"&&!button.disabled)'),true,'Returning from settings makes the actual reconnect action available');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Returning from settings leaves reconnect under renter control');
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?setup=1&permission-return=1'});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("button")');attempt++)await sleep(50);
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate('Array.from(document.querySelectorAll("button")).some(button=>button.textContent.includes("Reconnect"))');attempt++)await sleep(50);
  await browser.evaluate('Array.from(document.querySelectorAll("button")).find(button=>/Reconnect notifications/.test(button.textContent)).click()');
  for(let attempt=0;attempt<100&&!await browser.evaluate('window.__notificationEvents?.includes("subscribe")');attempt++)await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['permission','subscribe'],'Returning to the page during the permission prompt must still create one opted-in push subscription');
  assert.equal(await browser.evaluate('window.Notification.permission'),'granted');
  await browser.evaluate("localStorage.setItem('dbc_chat_notification_offer:account-a','dismissed')");
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/account'});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(50);
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("section")');attempt++)await sleep(50);
  assert.equal(await browser.evaluate('!!document.querySelector("section")'),true,'The notification bell setup remains reopenable after an invitation is dismissed');
  await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('registration-fail=1')){const original=navigator.serviceWorker.register;navigator.serviceWorker.register=async(...args)=>{window.__registrationAttempts=(window.__registrationAttempts||0)+1;if(window.__registrationAttempts===1)throw Error('Temporary registration failure');return original(...args)}}`});
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?setup=1&registration-fail=1'});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!document.querySelector("[data-testid=renter-notification-toggle]")');attempt++)await sleep(50);
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate('document.querySelector("[role=alert]")?.textContent.includes("Temporary registration failure")');attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`!!Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Retry notification setup')`),true,'A temporary browser registration failure offers a setup retry');
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Retry notification setup').click()`);
  for(let attempt=0;attempt<100&&!await browser.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Reconnect notifications'&&!button.disabled)`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Reconnect notifications'&&!button.disabled)`),true,'Successful retry restores the enable action');
  assert.equal(await browser.evaluate('window.__registrationAttempts'),2,'Retry runs the actual registration again');
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Retrying setup does not request permission or create a subscription');
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?error=1'}); await sleep(200);
  assert.equal(await browser.evaluate('document.querySelector("h1")?.textContent'),'Account workspace','A notification API failure stays inside the notification control and does not replace the renter account page');
  assert.equal(await browser.evaluate('document.querySelector("p")?.textContent'),'Messages remain available');
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="renter-notification-read-retry"]')`);attempt++)await sleep(30);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="renter-notification-read-retry"]')`),true,'A chat setup action opens notification settings even when the device query fails');
  assert.match(await browser.evaluate(`document.querySelector('section [role="alert"]')?.textContent??''`),/couldn’t check your notification settings/i);
  await browser.evaluate(`document.querySelector('[data-testid="renter-notification-read-retry"]').click()`);
  for(let attempt=0;attempt<100&&await browser.evaluate(`!!document.querySelector('[data-testid="renter-notification-read-retry"]')`);attempt++)await sleep(30);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="renter-notification-read-retry"]')`),false,'Retry gets a new device read without leaving the settings panel');
  assert.equal(await browser.evaluate(`!!document.querySelector('section[aria-label="Rental notification settings"]')`),true);
  await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source: `if(location.search.includes('-silent=1')){const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===20000?1400:ms,...args)}`});
  for (const silentRead of ['device', 'endpoint']) {
    await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?active=1&'+silentRead+'-silent=1'});
    const bellSelector = '[data-testid="renter-notification-toggle"]';
    for (let attempt=0;attempt<80&&!await browser.evaluate(`!!document.querySelector('${bellSelector}')`);attempt++) await sleep(20);
    await browser.evaluate(`document.querySelector('${bellSelector}').click()`);
    const checking = `document.querySelector('#renter-notification-settings')?.textContent.includes('Checking this device’s alerts')`;
    for (let attempt=0;attempt<50&&!await browser.evaluate(checking);attempt++) await sleep(20);
    assert.ok(await browser.evaluate(checking), `A pending ${silentRead} read shows checking status`);
    assert.equal(await browser.evaluate(`document.querySelector('#renter-notification-settings').textContent.includes('Alerts aren’t ready yet')`), false);
    assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('#renter-notification-settings button')).some(button=>/enable notifications|reconnect notifications/i.test(button.textContent))`), false, 'A pending read cannot request permissions or register an endpoint');
    const retrySelector = '[data-testid="renter-notification-read-retry"]';
    for (let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('${retrySelector}')`);attempt++) await sleep(25);
    assert.ok(await browser.evaluate(`!!document.querySelector('${retrySelector}')`), `A silent ${silentRead} read can be retried`);
    await browser.evaluate(`document.querySelector('${retrySelector}').click()`);
    for (let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('${bellSelector}')?.dataset.enabled==='true'`);attempt++) await sleep(25);
    assert.equal(await browser.evaluate(`document.querySelector('${bellSelector}')?.dataset.enabled`), 'true', 'Retry restores the existing browser subscription');
    assert.deepEqual(await browser.evaluate('window.__notificationEvents'), []);
    assert.equal(await browser.evaluate('Boolean(window.__subscribeArguments)'), false);
  }
  await browser.cmd('Page.navigate', {url:'http://127.0.0.1:' + server.address().port + '/?active=1&messages=off&booking=off'});
  for(let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.getAttribute('aria-label')?.includes('all notification types are off')`);attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.getAttribute('aria-label')`),/connected; all notification types are off/i,'The bell does not claim alerts are on when both categories are disabled');
  await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('key-rotation=1')) { let current={endpoint:'https://push.example.invalid/old',options:{applicationServerKey:new Uint8Array([2]).buffer},unsubscribe:async()=>{window.__notificationEvents.push('unsubscribe');current=null;return true},toJSON:()=>({endpoint:'https://push.example.invalid/old',keys:{p256dh:'old',auth:'old'}})};navigator.serviceWorker.register=async()=>Object.assign(new EventTarget(),{active:Object.assign(new EventTarget(),{state:'activated'}),pushManager:{getSubscription:async()=>current,subscribe:async()=>{window.__notificationEvents.push('subscribe');return current={endpoint:'https://push.example.invalid/new',options:{applicationServerKey:new Uint8Array([1]).buffer},toJSON:()=>({endpoint:'https://push.example.invalid/new',keys:{p256dh:'new',auth:'new'}})}}}});}`});
  await browser.cmd('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/?active=1&key-rotation=1'});
  for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="renter-notification-toggle"]')`);attempt++)await sleep(50);
  await browser.evaluate('window.dispatchEvent(new Event("dbc:open-renter-notifications"))');
  for(let attempt=0;attempt<100&&!await browser.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Reconnect notifications'&&!button.disabled)`);attempt++)await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),[],'Opening settings does not silently unsubscribe a mismatched key');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'false','A mismatched key is not reported as connected');
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Reconnect notifications').click()`);
  for(let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.dataset.enabled==='true'`);attempt++)await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__notificationEvents'),['unsubscribe','subscribe'],'Explicit reconnect replaces the old subscription before registering the new one');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').dataset.enabled`),'true','The new endpoint is accepted before alerts are shown as connected');
  console.log('PASS notification guide and enable flow: desktop, Android, iPhone, permission prompt, key rotation, and push subscription; synthetic browser only.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { if (browser) { try { await Promise.race([browser.cmd('Browser.close'), sleep(1000)]); } catch {} try { browser.close(); } catch {} } if (chrome && chrome.exitCode === null && chrome.signalCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await Promise.race([done, sleep(2000)]); } if (server) { server.closeAllConnections(); await Promise.race([new Promise(resolve => server.close(resolve)), sleep(1000)]); } try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {} process.exit(process.exitCode ?? 0); });
