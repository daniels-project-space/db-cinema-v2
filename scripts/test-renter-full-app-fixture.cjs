const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');
const { ConvexHttpClient } = require('convex/browser');
const { makeFunctionReference } = require('convex/server');

const root = path.resolve(__dirname, '..');
if (!process.argv.includes('--isolated')) {
  const result = spawnSync('unshare', ['-n', process.execPath, __filename, '--isolated'], { cwd: root, stdio: 'inherit', env: { PATH: process.env.PATH }, timeout: 360000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const setup = spawnSync('sh', ['-c', 'ip link set lo up && test "$(ip -o link show | wc -l)" -eq 1 && ip -o -4 addr show lo | grep -q "127.0.0.1/8"'], { stdio: 'inherit' });
assert.equal(setup.status, 0, 'Refusing to run without a loopback-only network namespace');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-renter-full-app-'));
const home = path.join(workspace, 'home'), app = path.join(workspace, 'app');
fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(app, { recursive: true });
const children = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), CONVEX_AGENT_MODE: 'anonymous', NEXT_TELEMETRY_DISABLED: '1' };
const source = fs.readFileSync(path.join(root, 'scripts/test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
function child(command, args, options) {
  const processChild = spawn(command, args, { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  processChild.output = ''; processChild.stdout.on('data', data => { processChild.output += data; }); processChild.stderr.on('data', data => { processChild.output += data; });
  children.push(processChild); return processChild;
}
async function ready(processChild, predicate, label) {
  for (let attempt = 0; attempt < 180 && !predicate(processChild.output) && !processChild.output.includes('✘ [ERROR]') && processChild.exitCode === null; attempt++) await wait(1000);
  assert(predicate(processChild.output), `${label} failed: ${processChild.output.slice(-2500)}`);
}
(async () => {
  let dashboard, browser;
  try {
    for (const entry of ['convex', 'shared', 'src', 'public', 'package.json', 'tsconfig.json', 'postcss.config.mjs', 'next.config.ts', 'next-env.d.ts'])
      fs.cpSync(path.join(root, entry), path.join(app, entry), { recursive: true });
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'dir');
    fs.rmSync(path.join(app, 'convex/crons.ts'), { force: true });
    const configPath = path.join(app, 'next.config.ts');
    const config = fs.readFileSync(configPath, 'utf8');
    assert(config.includes("connect-src 'self' https: wss:"), 'Expected original CSP before applying temporary local-only override');
    fs.writeFileSync(configPath, config.replace("connect-src 'self' https: wss:", "connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*"));
    const binaryCache = '/root/.cache/convex/binaries';
    const cache = path.join(home, '.cache/convex/binaries'); fs.mkdirSync(cache, { recursive: true });
    const versions = fs.readdirSync(binaryCache).filter(name => /^precompiled-[\w.-]+$/.test(name) && fs.existsSync(path.join(binaryCache, name, 'convex-local-backend')));
    assert(versions.length, 'Cached local backend required');
    for (const version of versions) fs.symlinkSync(path.join(binaryCache, version), path.join(cache, version), 'dir');
    const versionStub = path.join(workspace, 'convex-version-stub.cjs');
    fs.writeFileSync(versionStub, `const original=globalThis.fetch;globalThis.fetch=(url,...args)=>{const target=String(url);if(target==='https://version.convex.dev/v1/local_backend_version')return Promise.resolve(new Response(JSON.stringify({version:${JSON.stringify(versions[0])}}),{headers:{'content-type':'application/json'}}));if(!/^http:\\/\\/127\\.0\\.0\\.1(?::[0-9]+)?(?:\\/|$)/.test(target))return Promise.reject(Error('External fetch blocked by isolated fixture'));return original(url,...args)};`);
    dashboard = http.createServer((_request, response) => { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"deployments":[]}'); });
    await new Promise(resolve => dashboard.listen(0, '127.0.0.1', resolve));
    const dashboardCache = path.join(home, '.cache/convex/dashboard'); fs.mkdirSync(dashboardCache, { recursive: true });
    fs.writeFileSync(path.join(dashboardCache, 'config.json'), JSON.stringify({ port: dashboard.address().port, apiPort: dashboard.address().port, version: versions[0] }));
    fs.writeFileSync(path.join(app, 'convex/full_app_fixture.ts'), `import {mutation} from './_generated/server'; export const seed=mutation({args:{},handler:async ctx=>{const now=Date.now(),email='renter@example.invalid',token='synthetic-renter-session';const account=await ctx.db.insert('accounts',{email,name:'Synthetic Renter',createdAt:now});await ctx.db.insert('sessions',{token,accountId:account,createdAt:now,expiresAt:now+3600000});const image='/images/home/ready-to-shoot-kit-20261028.webp';const listing=await ctx.db.insert('listings',{slug:'synthetic-camera-kit',title:'Synthetic cinema camera kit',category:'Cameras',pricing:{daily:50},depositAmount:0,components:[],active:true,sourceImages:[image]});const start=Date.UTC(2030,0,2),end=Date.UTC(2030,0,4);const booking=await ctx.db.insert('bookings',{status:'confirmed',accountId:account,guestEmail:email,lineItems:[{listingId:listing,title:'Synthetic cinema camera kit',start,end,qty:1,lineTotal:150,pickupTime:'10:00',returnTime:'18:00'}],fulfilment:'pickup',deliveryFee:0,subtotal:150,discount:0,depositAmount:0,total:150,currency:'GBP'});await ctx.db.insert('messages',{accountId:account,bookingId:booking,sender:'renter',text:'Synthetic question about my rental.',at:now});await ctx.db.insert('messages',{accountId:account,bookingId:booking,sender:'bot',text:'Synthetic answer for the local fixture.',at:now+1});return {token,booking};}});`);
    const convex = child(path.join(app, 'node_modules/.bin/convex'), ['dev', '--typecheck', 'disable', '--codegen', 'disable', '--tail-logs', 'disable', '--local-backend-version', versions[0]], { cwd: app, env: { ...env, NODE_OPTIONS: `--require=${versionStub}` } });
    await ready(convex, output => output.includes('Convex functions ready!'), 'Local Convex');
    assert(convex.output.includes('[Local]') || convex.output.includes('Configured a local deployment'), 'Refusing nonlocal Convex');
    const endpoint = convex.output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]; assert(endpoint, 'Local endpoint missing');
    const fixture = await new ConvexHttpClient(endpoint).mutation(makeFunctionReference('full_app_fixture:seed'), {});
    const next = child(path.join(app, 'node_modules/.bin/next'), ['dev', '--webpack', '-H', '127.0.0.1', '-p', '34567'], { cwd: app, env: { ...env, NEXT_PUBLIC_CONVEX_URL: endpoint, NEXT_PUBLIC_CONVEX_SITE_URL: endpoint } });
    await ready(next, output => /Ready in/.test(output), 'Isolated Next');
    const warmup = await fetch('http://127.0.0.1:34567/account', { signal: AbortSignal.timeout(120000) });
    assert.equal(warmup.status, 200, 'The isolated account route must compile successfully before browser navigation');
    const profile = path.join(workspace, 'chrome');
    browser = child('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { cwd: app, env });
    const portFile = path.join(profile, 'DevToolsActivePort');
    let port = '';
    for (let attempt=0;attempt<100&&!/^\d{1,5}$/.test(port);attempt++) {
      try { port=fs.readFileSync(portFile, 'utf8').split('\n')[0].trim(); } catch {}
      if (!/^\d{1,5}$/.test(port)) await wait(100);
    }
    assert(/^\d{1,5}$/.test(port) && Number(port)>0 && Number(port)<=65535, 'Chrome did not publish a valid debugging port');
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    const client = await connect('about:blank'); await client.cmd('Page.enable'); await client.cmd('Network.enable'); await client.cmd('Runtime.enable');
    const browserDiagnostics=[];
    client.on(event=>{if(['Network.webSocketCreated','Network.webSocketClosed','Network.webSocketFrameError','Runtime.exceptionThrown'].includes(event.method))browserDiagnostics.push({method:event.method,requestId:event.params?.requestId,error:event.params?.errorMessage,description:event.params?.exceptionDetails?.text,url:event.method==='Network.webSocketCreated' ? String(event.params?.url??'').replace(/\?.*/, '') : undefined});if(browserDiagnostics.length>50)browserDiagnostics.shift();});
    await client.cmd('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('dbc_acct',${JSON.stringify(fixture.token)})` });
    for (const [name,width,height] of [['narrow',320,640],['mobile',390,844],['desktop',1440,960]]) {
      await client.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: name === 'mobile' });
      if(name==='narrow'){
        await client.cmd('Page.navigate', { url: `http://127.0.0.1:34567/account?tab=chat&rental=${encodeURIComponent(fixture.booking)}` });
        for(let attempt=0;attempt<60;attempt++){if(await client.evaluate(`!![...document.querySelectorAll('button,a')].find(element=>element.textContent.includes('Message about this rental'))`))break;if(next.exitCode!==null || next.signalCode!==null)throw Error(`Isolated Next exited: ${next.output.slice(-2500)}`);await wait(1000);}
        assert(await client.evaluate(`(()=>{const target=[...document.querySelectorAll('button,a')].find(element=>element.textContent.includes('Message about this rental'));if(!target)return false;target.click();return true})()`), `Synthetic rental chat entry is available: ${JSON.stringify(await client.evaluate(`({url:location.href,text:document.body?.innerText?.slice(0,1200)})`))}; Browser: ${JSON.stringify(browserDiagnostics)}; Next: ${next.output.slice(-1500)}; Convex: ${convex.output.slice(-2000)}`);
      }
      for(let attempt=0;attempt<60;attempt++){if(await client.evaluate(`document.body?.innerText.includes('Synthetic question about my rental.')`))break;if(next.exitCode!==null || next.signalCode!==null)throw Error(`Isolated Next exited before chat loaded (${next.exitCode ?? next.signalCode}): ${next.output.slice(-2500)}`);await wait(1000);}
      assert(browserDiagnostics.some(event=>event.method==='Network.webSocketCreated'&&event.url?.startsWith(endpoint.replace(/^http/, 'ws')+'/')), `The authenticated browser must connect to the same isolated Convex backend used to seed data: ${JSON.stringify(browserDiagnostics)}`);
      const evidence = await client.evaluate(`(async()=>{await document.fonts.ready;return {title:document.title,path:location.pathname,text:document.body.innerText,inter:document.fonts.check('16px Inter'),font:getComputedStyle(document.body).fontFamily,width:document.documentElement.scrollWidth}})()`);
      assert.equal(evidence.path, '/account', `Wrong route: ${JSON.stringify(evidence)}; Next: ${next.output.slice(-1500)}`); assert(/DB Cinema/i.test(evidence.title)); assert(evidence.text.includes('Synthetic question about my rental.')); assert(evidence.inter && /Inter/i.test(evidence.font), `Expected loaded Inter font: ${JSON.stringify(evidence)}`); assert(evidence.width <= width, 'Page overflows horizontally');
      assert(evidence.text.includes('Synthetic cinema camera kit') && !evidence.text.includes('Invalid Date'), 'Synthetic rental must have a real item and valid dates');
      const photo=await client.evaluate(`(()=>{const images=[...document.images].filter(image=>(image.currentSrc||image.src).includes('ready-to-shoot-kit-20261028'));return images.some(image=>image.complete&&image.naturalWidth>0)})()`);
      assert(photo,'The synthetic listing photo must actually load in the isolated browser');
      const disclosure = await client.evaluate(`(()=>{const details=document.querySelector('[data-testid="renter-verification-summary"]'), summary=details?.querySelector('summary'), link=document.querySelector('[data-testid="renter-verification-direct-link"]'), a=summary?.getBoundingClientRect(), b=link?.getBoundingClientRect();return {open:details?.open,status:summary?.innerText,href:link?.getAttribute('href'),linkLabel:link?.getAttribute('aria-label'),height:b?.height,separate:!!(details&&link&&!details.contains(link)),within:!!(a&&b&&b.left>=a.left&&b.right<=a.right&&b.top>=a.top&&b.bottom<=a.bottom)}})()`);
      assert.equal(disclosure.open, false, 'Verification details must not crowd the chat by default');
      assert.match(disclosure.status, /Verification/); assert.equal(disclosure.href, `/account/verification/${fixture.booking}`); assert.equal(disclosure.linkLabel, 'Open rental verification'); assert(disclosure.height >= 44 && disclosure.separate && disclosure.within, `Direct verification action must be independently accessible: ${JSON.stringify(disclosure)}`);
      const initialClip = await client.evaluate(`(()=>{const scroller=document.querySelector('[aria-label="Rental conversation"]'),top=scroller.getBoundingClientRect().top;return [...scroller.querySelectorAll('[data-message-id]')].map(node=>node.getBoundingClientRect()).some(bounds=>bounds.top<top-1&&bounds.bottom>top+1)})()`);
      assert.equal(initialClip,false,'A partially clipped bubble must not appear to overlap the verification bar on initial view');
      const scrollGeometry = await client.evaluate(`(()=>{const scroller=document.querySelector('[aria-label="Rental conversation"]'),verification=document.querySelector('[data-testid="renter-verification-summary"]');scroller.scrollTop=0;const bounds=scroller.getBoundingClientRect(),bar=verification.getBoundingClientRect(),bubble=[...scroller.querySelectorAll('[data-message-id]')].find(node=>node.innerText.includes('Synthetic question about my rental.'))?.getBoundingClientRect();return{scrollTop:scroller.scrollTop,viewportTop:bounds.top,viewportBottom:bounds.bottom,barBottom:bar.bottom,bubbleTop:bubble?.top,bubbleBottom:bubble?.bottom}})()`);
      assert(scrollGeometry.viewportTop>=scrollGeometry.barBottom-1 && scrollGeometry.bubbleTop>=scrollGeometry.viewportTop-1 && scrollGeometry.bubbleBottom<=scrollGeometry.viewportBottom+1, `The first message must be fully reachable without overlapping verification: ${JSON.stringify(scrollGeometry)}`);
      fs.writeFileSync(`/tmp/dbc-renter-full-app-${name}.png`, Buffer.from((await client.cmd('Page.captureScreenshot', { format:'png' })).data, 'base64'));
      await client.evaluate(`(()=>{const details=document.querySelector('[data-testid="renter-verification-summary"]');details.open=false;details.querySelector('summary').focus()})()`);
      await client.cmd('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'}); await client.cmd('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"]').open`), true, 'Keyboard opens verification details');
      assert.equal(await client.evaluate(`(()=>{const progress=document.querySelector('[aria-label="Rental verification progress"]');return !!progress&&progress.getBoundingClientRect().height>0})()`), true, 'Keyboard opening reveals the verification progress while the separately checked direct link remains available');
      await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"]').open=false`);
      console.log(`PASS isolated full-app ${name}: /account, synthetic authenticated chat, Inter loaded, no horizontal overflow`);
    }
    client.close();
  } finally {
    for (const processChild of children) if (processChild.pid) { try { process.kill(-processChild.pid, 'SIGTERM'); } catch {} }
    for (const processChild of children) for (let i=0;i<50&&processChild.exitCode===null&&processChild.signalCode===null;i++) await wait(100);
    for (const processChild of children) if (processChild.pid && processChild.exitCode === null && processChild.signalCode === null) { try { process.kill(-processChild.pid, 'SIGKILL'); } catch {} }
    if (dashboard) await new Promise(resolve => dashboard.close(resolve));
    fs.rmSync(workspace, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
