const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-owner-notification-permission-'));
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let server, chrome, browser;

async function main() {
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{OwnerNotificationBell}from'./src/components/admin/OwnerNotificationBell';createRoot(document.getElementById('root')).render(<main><h1>Admin workspace</h1><OwnerNotificationBell token="synthetic-admin"/></main>);`;
  const apiMock = `export const api={adminNotifications:{device:'device',subscribe:'subscribe',disable:'disable'}};`;
  const convexMock = `export const useQuery=(key,args)=>args==='skip'?undefined:{configured:true,enabled:!!window.__deviceEnabled,publicKey:'AQ',matchesSubscription:!!window.__deviceEnabled&&!!args.browserSubscription&&JSON.stringify(args.browserSubscription)===JSON.stringify(window.__serverSubscription)};export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([id,{query,args}])=>[id,window.__failServerMatch&&args.browserSubscription?new Error('Server match unavailable'):window.__stallServerDevice&&!args.browserSubscription?undefined:useQuery(query,args)]));export const useMutation=key=>async args=>{window.__calls.push({key,args});if(key==='subscribe'){if(window.__stallSave)return new Promise(resolve=>{window.__finishStalledSave=resolve});if(window.__missingReceipt)return {};if(location.search.includes('fail=1'))throw Error('Unable to save alert settings');window.__deviceEnabled=true;window.__serverSubscription={endpoint:args.endpoint,p256dh:args.p256dh,auth:args.auth};return {enabled:true}}if(key==='disable'){if(window.__stallDisable)return new Promise(resolve=>{window.__finishStalledDisable=resolve});window.__deviceEnabled=false;}};`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, bundle: true, write: false,
    outdir: path.join(directory, 'out'), platform: 'browser', format: 'iife', jsx: 'automatic',
    loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{ name: 'notification-fixture', setup(build) {
      build.onResolve({ filter: /^convex\/(react|server)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onResolve({ filter: /^@cvx\/_generated\/api$/ }, () => ({ path: '@cvx/_generated/api', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: args.path === 'convex/react' ? convexMock : args.path === 'convex/server' ? 'export const getFunctionName=ref=>ref;' : apiMock }));
    } }]
  });
  server = http.createServer((request, response) => {
    if (request.url === '/site-fonts.css') {
      response.setHeader('content-type', 'text/css');
      return response.end(fs.readFileSync(path.join(root, 'src/app/fonts.css')));
    }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) {
      response.setHeader('content-type', 'font/woff2');
      return response.end(fs.readFileSync(path.join(root, 'public', request.url)));
    }
    if (request.url === '/bundle.js' || request.url === '/style.css') {
      const css = request.url === '/style.css';
      response.setHeader('content-type', css ? 'text/css' : 'text/javascript');
      response.end(bundle.outputFiles.find(file => file.path.endsWith(css ? '.css' : '.js')).text);
      return;
    }
    response.setHeader('content-type', 'text/html');
    response.end('<title>DB Cinema Rentals owner alerts</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/site-fonts.css"><style>*{box-sizing:border-box}body{margin:0;background:#111;color:#eee;font-family:Inter,sans-serif}#root{width:100%;padding:12px}main{max-width:440px;margin:auto}h1{font:600 20px "Space Grotesk",sans-serif}button[aria-label*=alerts]{min-height:44px;padding:9px 12px;border:1px solid #e5c29a66;border-radius:11px;background:linear-gradient(135deg,#d5a574,#a57750);color:#21170e;font:600 12px Inter,sans-serif}button svg{width:16px;height:16px} [role=alert]{max-width:360px;color:#ffe0a8;font-size:12px}</style><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = path.join(directory, 'chrome');
  chrome = spawn(process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let port;
  for (let attempt = 0; attempt < 100; attempt++) {
    try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; }
    catch { await sleep(100); }
  }
  assert(port, 'Headless Chrome starts for the isolated notification fixture');
  process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
  browser = await connect();
  await browser.cmd('Page.enable');
  await browser.cmd('Runtime.enable');
  await browser.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `
    const rotated=location.search.includes('rotated=1');
    window.__stallRegistration=location.search.includes('stall-registration=1');
    window.__stallSubscription=location.search.includes('stall-subscription=1');
    window.__stallServerDevice=location.search.includes('stall-server-device=1');
    window.__failServerMatch=location.search.includes('fail-server-match=1');
    window.__stallPermission=location.search.includes('stall-permission=1');
    if(window.__stallPermission){const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===45000?150:delay,...args);}
    if (window.__stallRegistration || window.__stallSubscription || window.__stallServerDevice) {
      const original=window.setTimeout;window.setTimeout=(run,delay,...args)=>original(run,delay===15000?150:delay,...args);
    }
    window.__deviceEnabled=location.search.includes('mismatch=1')||rotated;window.__serverSubscription=window.__deviceEnabled?{endpoint:'https://fcm.googleapis.com/old',p256dh:'old',auth:'old'}:null;window.__calls=[];window.__events=[];window.__browserSubscription=null;
    if(window.__deviceEnabled)window.__browserSubscription={options:{applicationServerKey:new Uint8Array([rotated?2:1]).buffer},toJSON:()=>({endpoint:'https://fcm.googleapis.com/current',keys:{p256dh:'new-key',auth:'new-auth'}}),unsubscribe:async()=>{window.__events.push('unsubscribe');window.__browserSubscription=null;return true}};
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:{register:async()=>window.__stallRegistration?new Promise(resolve=>{window.__finishStalledRegistration=resolve}):Object.assign(new EventTarget(),{active:{state:'activated'},installing:rotated?{state:'installing'}:null,pushManager:{
      getSubscription:async()=>{if(window.__stallSubscription)return new Promise(resolve=>{window.__finishStalledSubscription=resolve});if(window.__failSubscriptionRead){window.__failSubscriptionRead=false;throw Error('Temporary push subscription check failure');}return window.__browserSubscription;},
      subscribe:async()=>{window.__events.push('subscribe');window.__browserSubscription={options:{applicationServerKey:new Uint8Array([1]).buffer},toJSON:()=>({endpoint:'https://fcm.googleapis.com/fcm/send/synthetic',keys:{p256dh:'synthetic-key',auth:'synthetic-auth'}}),unsubscribe:async()=>{if(window.__stallUnsubscribe)return new Promise(resolve=>{window.__finishStalledUnsubscribe=resolve});window.__browserSubscription=null;return true}};return window.__browserSubscription}
    }})}});
    window.PushManager=function(){};window.Notification=function(){};
    window.__notificationPermissionStatus=new EventTarget();
    Object.defineProperty(navigator,'permissions',{configurable:true,value:{query:async()=>window.__notificationPermissionStatus}});
    window.__permission=new URLSearchParams(location.search).has('granted')?'granted':'default';
    Object.defineProperty(window.Notification,'permission',{configurable:true,get:()=>window.__permission});
    window.Notification.requestPermission=async()=>{window.__events.push('permission');if(window.__stallPermission)return new Promise(resolve=>{window.__finishStalledPermission=resolve});window.__permission=location.search.includes('denied')?'denied':'granted';document.dispatchEvent(new Event('visibilitychange'));return window.__permission};
  ` });

  async function open(width, query = '') {
    await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: true });
    await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/admin${query}` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('!!document.querySelector("button[aria-label*=alerts]")'); attempt++) await sleep(50);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.disabled === false'); attempt++) await sleep(50);
    const layout = await browser.evaluate(`(()=>{const button=document.querySelector('button[aria-label*=alerts]');return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,buttonHeight:button?.getBoundingClientRect().height,disabled:button?.disabled,label:button?.innerText}})()`);
    assert(layout.width === width && layout.scrollWidth <= width, `Alert control fits ${width}px phone width: ${JSON.stringify(layout)}`);
    assert(layout.buttonHeight >= 44 && !layout.disabled, `Alert action is ready and touch-sized at ${width}px: ${JSON.stringify(layout)}`);
    return layout;
  }

  for (const [parameter, block, finish] of [["stall-registration", "__stallRegistration", "__finishStalledRegistration"],["stall-subscription", "__stallSubscription", "__finishStalledSubscription"]]) {
    await open(390,`?${parameter}=1`);
    assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').innerText`),'Retry alerts');
    assert.match(await browser.evaluate(`document.querySelector('[role=alert]').innerText`),/Could not check this device/);
    await browser.evaluate(`window[${JSON.stringify(block)}]=false;document.querySelector('button[aria-label*=alerts]').click()`);
    for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('button[aria-label*=alerts]')?.innerText==='Phone alerts'`);attempt++)await sleep(50);
    assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').innerText`),'Phone alerts');
    await browser.evaluate(`window[${JSON.stringify(finish)}](null)`);
    assert.equal(await browser.evaluate('window.__calls.length'),0,'A status retry does not change subscription settings');
    assert.equal(await browser.evaluate('window.__events.length'),0,'A status retry does not request browser permission');
  }
  for (const [parameter, block] of [["stall-server-device", "__stallServerDevice"],["fail-server-match", "__failServerMatch"]]) {
    await open(390,`?${parameter}=1&mismatch=1&granted=1`);
    assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').innerText`),'Retry alerts');
    await browser.evaluate(`window[${JSON.stringify(block)}]=false;document.querySelector('button[aria-label*=alerts]').click()`);
    for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('button[aria-label*=alerts]')?.innerText==='Reconnect alerts'`);attempt++)await sleep(50);
    assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').innerText`),'Reconnect alerts');
    assert.equal(await browser.evaluate('window.__calls.length'),0,'Server status recovery is read-only');
    assert.deepEqual(await browser.evaluate('window.__events'),[],'Server status recovery cannot prompt or change an existing device');
  }
  await open(390,'?stall-permission=1');
  await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').click()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('[role=alert]')?.innerText.includes('permission prompt did not respond')`);attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('[role=alert]')?.innerText`),/permission prompt did not respond/);
  await browser.evaluate(`window.__finishStalledPermission("granted")`);
  assert.equal(await browser.evaluate('window.__calls.length'),0,'A late browser permission reply cannot subscribe');
  await browser.evaluate(`window.__stallPermission=false;document.querySelector('button[aria-label*=alerts]').click()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate('window.__calls.length');attempt++)await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__events'),['permission','permission','subscribe'],'A fresh tap can enable alerts cleanly after timeout');
  await open(390);
  await browser.evaluate(`window.__stallSave=true;const original=window.setTimeout;window.restoreSaveTimer=()=>{window.setTimeout=original};window.setTimeout=(run,delay,...args)=>original(run,delay===45000?100:delay,...args);document.querySelector('button[aria-label*=alerts]').click()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('[role=alert]')?.innerText.includes('confirm phone alerts')`);attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('[role=alert]')?.innerText`),/Couldn’t confirm phone alerts/);
  await browser.evaluate(`window.__finishStalledSave({enabled:true});window.__stallSave=false;window.__missingReceipt=true;document.querySelector('button[aria-label*=alerts]').click()`);await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'false','A late or missing receipt cannot show enabled phone alerts');
  await browser.evaluate(`window.__missingReceipt=false;window.restoreSaveTimer();document.querySelector('button[aria-label*=alerts]').click()`);await sleep(50);
  const savedDeviceCalls=await browser.evaluate('window.__calls');
  assert.equal(savedDeviceCalls.length,3);
  assert(savedDeviceCalls.every(call=>JSON.stringify(call)===JSON.stringify(savedDeviceCalls[0])),'Reconnect uses the same browser subscription and device');
  assert.deepEqual(await browser.evaluate('window.__events'),['permission','subscribe']);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'true');
  await open(320);
  const setOffline = offline => browser.evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:${!offline}});window.dispatchEvent(new Event('${offline?'offline':'online'}'))`);
  const alertButton = 'document.querySelector("button[aria-label*=alerts]")';
  await setOffline(true);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`${alertButton}.disabled`);attempt++)await sleep(30);
  assert.equal(await browser.evaluate(`${alertButton}.disabled`),true);
  assert.match(await browser.evaluate('document.body.innerText'),/Reconnect to change phone alerts/);
  await browser.evaluate(`${alertButton}.dispatchEvent(new MouseEvent('click',{bubbles:true}))`);
  assert.deepEqual(await browser.evaluate('window.__events'),[]);
  assert.deepEqual(await browser.evaluate('window.__calls'),[]);
  await setOffline(false);
  for(let attempt=0;attempt<30&&await browser.evaluate(`${alertButton}.disabled`);attempt++)await sleep(30);
  assert.equal(await browser.evaluate(`${alertButton}.disabled`),false);
  assert.deepEqual(await browser.evaluate('window.__events'),[],'Reconnecting does not open the permission prompt');
  await browser.evaluate('document.querySelector("button[aria-label*=alerts]").click()');
  for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__calls.some(call=>call.key==='subscribe')"); attempt++) await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__events'), ['permission', 'subscribe'], 'A first tap requests browser permission before creating the push subscription');
  assert.equal(await browser.evaluate('window.Notification.permission'), 'granted');
  assert.equal(await browser.evaluate("window.__calls.at(-1).key"), 'subscribe', 'The confirmed subscription is saved after permission succeeds');
  assert.equal(await browser.evaluate('!!window.__browserSubscription'), true, 'A browser subscription is created only after permission is granted');
  for (let attempt = 0; attempt < 40 && !await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.innerText.includes("Phone alerts on")'); attempt++) await sleep(50);
  assert.equal(await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.innerText'), 'Phone alerts on');
  assert.equal(await browser.evaluate('!!document.querySelector("[role=alert]")'), false, 'A valid VAPID subscription does not leave a stale error in the phone control');
  fs.writeFileSync('/tmp/dbc-owner-notification-permission-320.png', Buffer.from((await browser.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await browser.evaluate(`const original=window.setTimeout;window.restoreDisableTimer=()=>{window.setTimeout=original};window.setTimeout=(run,delay,...args)=>original(run,delay===45000?100:delay,...args);window.__stallDisable=true;document.querySelector('button[aria-label*=alerts]').click()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('[role=alert]')?.innerText.includes('were turned off')`);attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('[role=alert]')?.innerText`),/Couldn’t confirm that phone alerts were turned off/);
  assert.equal(await browser.evaluate('!!window.__browserSubscription'),true,'A server timeout does not unsubscribe the active browser');
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'true');
  await browser.evaluate(`window.__finishStalledDisable();window.__stallDisable=false;window.__stallUnsubscribe=true;document.querySelector('button[aria-label*=alerts]').click()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('[role=alert]')?.innerText.includes('browser subscription could not be removed')`);attempt++)await sleep(50);
  assert.match(await browser.evaluate(`document.querySelector('[role=alert]')?.innerText`),/Phone alerts are off for this device/);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'false','A failed browser cleanup does not reverse the confirmed server disable');
  await browser.evaluate(`window.__stallUnsubscribe=false;window.__finishStalledUnsubscribe(false);window.restoreDisableTimer();document.querySelector('button[aria-label*=alerts]').click()`);
  for(let attempt=0;attempt<30&&!await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')==='true'`);attempt++)await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'true','A late cleanup reply does not affect a fresh enable');
  assert.deepEqual(await browser.evaluate('window.__events'),['permission','subscribe'],'A fresh enable reuses the already permitted subscription');
  await browser.evaluate(`window.__failSubscriptionRead=true;document.dispatchEvent(new Event('visibilitychange'))`);
  for (let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')==='true'`);attempt++) await sleep(50);
  const afterFailure=await browser.evaluate(`({label:document.querySelector('button[aria-label*=alerts]').innerText,warning:document.querySelector('[role=alert]')?.innerText??null})`);
  for (const width of [320, 1440]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width === 320 });
    const proof = await browser.evaluate(`(async()=>{
      await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('20px "Space Grotesk"')]);
      const button=document.querySelector('button[aria-label*=alerts]'),heading=document.querySelector('h1'),rect=button.getBoundingClientRect();
      return {title:document.title,path:location.pathname,viewport:innerWidth,label:button.innerText,warning:document.querySelector('[role=alert]')?.innerText,
        fits:rect.left>=0&&rect.right<=innerWidth&&rect.height>=44&&document.documentElement.scrollWidth===innerWidth,
        buttonFont:getComputedStyle(button).fontFamily,titleFont:getComputedStyle(heading).fontFamily,
        loaded:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))]};
    })()`);
    assert(proof.title === 'DB Cinema Rentals owner alerts' && proof.path === '/admin' && proof.viewport === width && proof.fits && proof.buttonFont.includes('Inter') && proof.titleFont.includes('Space Grotesk') && proof.loaded.includes('Inter') && proof.loaded.includes('Space Grotesk'), JSON.stringify(proof));
    console.log(JSON.stringify(proof));
    fs.writeFileSync(`/tmp/dbc-urgent-owner-notification-retry-${width}.png`, Buffer.from((await browser.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  }
  await browser.evaluate(`window.dispatchEvent(new Event('focus'))`);
  for (let attempt=0;attempt<20&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')!=='true'`);attempt++) await sleep(50);
  const afterFocus=await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`);
  assert.deepEqual({afterFailure,afterFocus},{afterFailure:{label:'Retry alerts',warning:'Could not check this device’s phone alerts. Try again.'},afterFocus:'true'},'A transient browser read stays separate from a real disable, and returning focus restores the matching subscription');
  await browser.evaluate(`window.__permission='denied';window.dispatchEvent(new Event('focus'))`);
  for (let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')==='true'`);attempt++) await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'false','Returning from same-tab browser settings exposes removed browser permission');
  await browser.evaluate(`window.__permission='granted';window.__notificationPermissionStatus.dispatchEvent(new Event('change'))`);
  for (let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')!=='true'`);attempt++) await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'true','Changing permission on a visible page restores the previously matched device');
  assert.deepEqual(await browser.evaluate(`window.__calls.map(call=>call.key)`),['subscribe','disable','disable','subscribe'],'Passive browser checks do not change any server setting beyond the prior explicit actions');
  await browser.evaluate(`window.__retainedSubscription=window.__browserSubscription;window.__browserSubscription=null;document.dispatchEvent(new Event('visibilitychange'))`);
  for (let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')==='true'`);attempt++) await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'false','Returning to admin exposes a lost subscription even while permission remains granted');
  await browser.evaluate(`window.__browserSubscription=window.__retainedSubscription;window.dispatchEvent(new Event('pageshow'))`);
  for (let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')!=='true'`);attempt++) await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'true','A recovered matching browser subscription restores the active label');
  await browser.evaluate(`window.__permission='denied';document.dispatchEvent(new Event('visibilitychange'))`);
  for (let attempt=0;attempt<30&&await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')==='true'`);attempt++) await sleep(50);
  assert.equal(await browser.evaluate(`document.querySelector('button[aria-label*=alerts]').getAttribute('aria-pressed')`),'false','Revoked phone permissions no longer look connected');
  assert.deepEqual(await browser.evaluate('window.__events'),['permission','subscribe'],'Read-only rechecks never request permission or recreate a subscription');

  await open(390, '?denied=1');
  await browser.evaluate('document.querySelector("button[aria-label*=alerts]").click()');
  for (let attempt = 0; attempt < 100 && !await browser.evaluate('!!document.querySelector("[role=alert]")'); attempt++) await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__events'), ['permission'], 'A denied browser prompt never creates a subscription');
  assert.match(await browser.evaluate('document.querySelector("[role=alert]")?.innerText'), /Allow phone alerts/);
  assert.equal(await browser.evaluate("window.__calls.some(call=>call.key==='subscribe')"), false);
  fs.writeFileSync('/tmp/dbc-owner-notification-denied-390.png', Buffer.from((await browser.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

  await open(390, '?granted=1');
  await browser.evaluate('document.querySelector("button[aria-label*=alerts]").click()');
  for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__calls.some(call=>call.key==='subscribe')"); attempt++) await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__events'), ['subscribe'], 'An already-granted browser permission is reused without another prompt');
  await open(390, '?granted=1&mismatch=1&fail=1');
  assert.equal(await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.getAttribute("aria-pressed")'), 'false', 'An enabled server device does not match a different browser subscription');
  await browser.evaluate('document.querySelector("button[aria-label*=alerts]").click()');
  for (let attempt = 0; attempt < 100 && !await browser.evaluate('!!document.querySelector("[role=alert]")'); attempt++) await sleep(50);
  assert.match(await browser.evaluate('document.querySelector("[role=alert]")?.innerText'), /Unable to save/);
  assert.equal(await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.getAttribute("aria-pressed")'), 'false', 'Failed server save cannot leave a stale enabled device displayed as connected');
  await open(390, '?granted=1&mismatch=1');
  await browser.evaluate('document.querySelector("button[aria-label*=alerts]").click()');
  for (let attempt = 0; attempt < 100 && !await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.getAttribute("aria-pressed")==="true"'); attempt++) await sleep(50);
  assert.equal(await browser.evaluate('document.querySelector("button[aria-label*=alerts]")?.getAttribute("aria-pressed")'), 'true', 'Saving the current browser subscription reconnects alerts');
  assert.equal(await browser.evaluate("window.__calls.at(-1).args.endpoint"), 'https://fcm.googleapis.com/current');
  await open(390, '?granted=1&rotated=1');
  assert.deepEqual(await browser.evaluate('window.__events'), [], 'Passive setup keeps the old subscription intact after key rotation, using an active worker even while an update installs');
  await browser.evaluate('document.querySelector("button[aria-label*=alerts]").click()');
  for (let attempt=0;attempt<30&&!await browser.evaluate(`window.__calls.some(call=>call.key==='subscribe')`);attempt++) await sleep(50);
  assert.deepEqual(await browser.evaluate('window.__events'), ['unsubscribe','subscribe'], 'An explicit reconnect replaces the old key and saves the new subscription once');
  assert.equal(await browser.evaluate("window.__calls.filter(call=>call.key==='subscribe').length"), 1);
  console.log('PASS admin phone-alert browser flow: 320/390px layout, permission prompt precedes subscription, denial is safe, and granted permission is reused. Synthetic browser only.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  if (browser) { try { await Promise.race([browser.cmd('Browser.close'), sleep(1000)]); } catch {} try { browser.close(); } catch {} }
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await Promise.race([done, sleep(2000)]); }
  if (server) { server.closeAllConnections(); await Promise.race([new Promise(resolve => server.close(resolve)), sleep(1000)]); }
  try { fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  process.exit(process.exitCode ?? 0);
});
