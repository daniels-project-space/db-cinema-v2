const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const source = fs.readFileSync('scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + '\nreturn connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const bundle = await esbuild.build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{CheckoutAccessoryOffers}from'./src/components/checkout/CheckoutAccessoryOffers';function App(){const[date,setDate]=useState('2030-11-06');const[,refresh]=useState(0);window.changeDate=setDate;window.refreshOffers=()=>refresh(n=>n+1);return <main><input id="checkout-email"/><button id="checkout-pay" disabled>Pay</button><CheckoutAccessoryOffers items={[{listingId:'synthetic-kit',title:'Kit',start:date,end:date,pickupTime:'09:00',returnTime:'18:00'}]}/></main>}createRoot(document.getElementById('root')).render(<App/>);` }, bundle: true, write: false, plugins: [{ name: 'fixture', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/cart\/CartProvider|@\/components\/SmartImage|@\/lib\/pricing|@\/lib\/dates)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', contents: args.path === 'convex/react' ? `export const useQuery=(_ref,args)=>{if(args==='skip')return undefined;if(window.failOffers)throw Error('synthetic query unavailable');if(window.silentOffers)return undefined;if(window.staleOffers||window.stockNeedsRefresh)return {offers:[],status:'refresh_required',percent:null};window.offerReadAttempt=args.readAttempt;if(window.noOffers)return {offers:[],status:'ready',percent:30};const date=new Date(args.items[0].start).toISOString().slice(0,10);return {offers:[{listingId:'synthetic-tripod',slug:'tripod',title:window.longOffer?'Long precision accessory with Superlongproductioncompatibilityreference that must wrap':'Tripod',start:date,end:window.multiOffer?'2030-11-10':date,pickupTime:'09:00',returnTime:'18:00',days:1,total:14,perDay:14,originalTotal:20,percent:30,deposit:0}],percent:30}};export const useAction=()=>async args=>{window.stockChecks=(window.stockChecks??0)+1;window.stockCheckArgs=args;if(window.refreshFails)throw Error('Synthetic stock refresh failure');window.stockNeedsRefresh=false;};` : args.path.includes('_generated/api') ? `export const api={liveRecommendations:{checkoutAccessoryOffers:'offers'},sync:{refreshCartStock:'refresh'}};` : args.path.includes('CartProvider') ? `export const useCart=()=>({addAsync:async(item,isCurrent)=>{if(window.holdAdd){window.holdAdd=false;await new Promise(resolve=>window.releaseAdd=resolve)}if(isCurrent&&!isCurrent())throw Error('Accessory dates changed');if(window.holdCommittedAdd){window.holdCommittedAdd=false;await new Promise(resolve=>window.releaseCommit=resolve)}window.added=item;return true}});` : args.path.includes('SmartImage') ? `export const SmartImage=()=>null;` : args.path.includes('pricing') ? `export const formatGbp=x=>String(x);` : `export const dayMs=x=>Date.parse(x+'T00:00:00Z');export const rentalDayMs=x=>Date.parse(String(x).slice(0,10)+'T00:00:00Z');` }));
  } }] });
  const styles = await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync('src/app/globals.css','utf8'), {from:'src/app/globals.css'});
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') {
      response.setHeader('content-type', 'text/javascript');
      return response.end(bundle.outputFiles[0].text);
    }
    if (request.url === '/styles.css') {
      response.setHeader('content-type', 'text/css');
      return response.end(styles.css);
    }
    response.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/styles.css"><div id="root" class="mx-auto max-w-xl p-3"></div><script>window.failOffers=true;window.added=false</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-offer-isolation-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${temporary}`], { stdio:'ignore', detached:true });
  let client;
  try {
    let port; for (let attempt=0;attempt<100;attempt++) {
      try {
        const candidate = fs.readFileSync(`${temporary}/DevToolsActivePort`,'utf8').split('\n')[0].trim();
        if (/^\d+$/.test(candidate) && Number(candidate) > 0 && Number(candidate) <= 65535) { port = candidate; break; }
      } catch {}
      if (chrome.exitCode !== null || chrome.signalCode !== null) break;
      await wait(100);
    }
    assert(port, `Chrome did not publish a valid DevTools port${chrome.exitCode !== null ? ` (exit ${chrome.exitCode})` : chrome.signalCode ? ` (signal ${chrome.signalCode})` : ''}`);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Runtime.enable');
    const messages=[];client.on(event=>{if(event.method==='Runtime.consoleAPICalled'&&event.params.type==='error')messages.push(event.params.args.map(arg=>arg.value??arg.description).join(' '));});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.textContent.includes('Accessory offers are temporarily unavailable')`);attempt++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('#checkout-email')&&document.querySelector('#checkout-pay').disabled&&!window.added`),true,'optional query failure does not remove checkout, enable payment, or add gear');
    assert(messages.some(message=>message.includes('Checkout accessory offers unavailable')),'failure is observable in browser logs');
    const retry = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry accessories')`;
    for (const width of [320, 768, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:width<600});
      assert(await client.evaluate(`(() => {
        const retry = (${retry});
        const bounds = retry.getBoundingClientRect();
        return bounds.left >= 0 && bounds.right <= innerWidth && bounds.height >= 44 && document.documentElement.scrollWidth <= innerWidth;
      })()`), `Retry remains touch-sized and inside the ${width}px viewport`);
      if (width !== 768) {
        const shot = await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-checkout-accessory-retry-${width}.png`,Buffer.from(shot.data,'base64'));
      }
    }
    await client.evaluate(`window.failOffers=false;window.staleOffers=true;(${retry}).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!(${retry})`);attempt++)await wait(50);
    assert.equal(await client.evaluate(`Boolean((${retry}))&&!window.added`),true,'Stale inventory gives a retry without showing outdated offers');
    await client.evaluate(`window.staleOffers=false;window.silentOffers=true;const originalTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>originalTimer(fn,ms===15000?100:ms,...args);(${retry}).focus();(${retry}).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!(${retry})`);attempt++)await wait(50);
    assert(await client.evaluate(`!!(${retry})&&!window.added&&document.querySelector('#checkout-pay').disabled`),'A silent refresh recovers without changing checkout or creating an offer');
    await client.evaluate(`window.silentOffers=false;(${retry}).focus();(${retry}).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('window.offerReadAttempt===3');attempt++)await wait(50);
    assert.equal(await client.evaluate(`window.offerReadAttempt===3&&!(${retry})`),true,'A fresh read restores offers on the same rental dates');
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Accessory offers','Retry preserves a stable keyboard focus target');
    await client.evaluate(`window.stockNeedsRefresh=true;window.refreshFails=true;window.changeDate('2030-11-07')`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!(${retry})`);attempt++)await wait(30);
    await client.evaluate(`(${retry}).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body.innerText.includes('Couldn’t refresh accessory availability.')`);attempt++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/Couldn’t refresh accessory availability/);
    assert.equal(await client.evaluate('window.stockChecks'),2,'Stale results request a refresh, including the earlier silent recovery');
    await client.evaluate(`window.refreshFails=false;(${retry}).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body.innerText.includes('Made for your kit')`);attempt++)await wait(30);
    assert.equal(await client.evaluate('window.stockChecks'),3);
    assert.equal(await client.evaluate(`new Date(window.stockCheckArgs.items[0].start).toISOString().slice(0,10)`),'2030-11-07');
    assert.equal(await client.evaluate('Boolean(window.added)'),false,'Refreshing stock does not add an accessory');
    await client.evaluate(`window.changeDate('2030-11-06')`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body.innerText.includes('Wed 6 Nov')`);attempt++)await wait(30);
    const offerButton = `document.querySelector('[aria-label="Compatible accessory offers"] button')`;
    assert.equal(await client.evaluate(`!!${offerButton}`),true,'Current dates show a compatible accessory after retry');
    assert.equal(await client.evaluate(`${offerButton}.getAttribute('aria-label')`),'Add Tripod','The button identifies the accessory to assistive technology');
    const windowRow = `document.querySelector('[aria-label="Compatible accessory offers"] article [data-testid="accessory-offer-window"]')`;
    assert.equal(await client.evaluate(`${windowRow}?.textContent.trim()`), 'Wed 6 Nov · 09:00–18:00', 'The accessory card discloses the exact dates and times before a renter can add it');

    await client.evaluate(`window.holdAdd=true;${offerButton}.click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('Boolean(window.releaseAdd)');attempt++)await wait(50);
    assert(await client.evaluate('Boolean(window.releaseAdd)'),'The original accessory is queued');
    await client.evaluate(`window.changeDate('2030-11-08')`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!${offerButton}&&!${offerButton}.disabled`);attempt++)await wait(50);
    await client.evaluate('window.releaseAdd()');await wait(100);
    assert.equal(await client.evaluate('Boolean(window.added)'),false,'Changing the associated dates cancels an already queued accessory');
    await client.evaluate(`${offerButton}.click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('Boolean(window.added)');attempt++)await wait(50);
    assert.equal(await client.evaluate('window.added.start'),'2030-11-08','The updated offer can be added deliberately');
    assert.equal(await client.evaluate(`${windowRow}?.textContent.trim()`), 'Fri 8 Nov · 09:00–18:00', 'The displayed dates move with the live offer');
    for (const width of [320, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:width<600});
      assert(await client.evaluate(`(() => {const row=${windowRow}, bounds=row?.getBoundingClientRect();return !!bounds&&bounds.left>=0&&bounds.right<=innerWidth&&row.scrollWidth<=row.clientWidth+1&&${offerButton}.getBoundingClientRect().height>=44})()`), `Accessory window and Add button fit at ${width}px`);
      const shot=await client.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(`/tmp/dbc-checkout-accessory-window-${width}.png`,Buffer.from(shot.data,'base64'));
    }
    await client.evaluate(`window.multiOffer=true;window.changeDate('2030-11-07')`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`${windowRow}?.textContent.includes('Sun 10 Nov')`);attempt++)await wait(50);
    assert.equal(await client.evaluate(`${windowRow}?.textContent.trim()`), 'Thu 7 Nov at 09:00 to Sun 10 Nov at 18:00', 'A multi-day offer visibly distinguishes its start and end times');
    assert(await client.evaluate(`${offerButton}.getAttribute('aria-describedby')===${windowRow}.id`), 'The add button announces the dates to screen readers');
    await client.evaluate(`window.longOffer=true;window.changeDate('2030-11-06')`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`${offerButton}?.getAttribute('aria-label').includes('Long precision')`);attempt++)await wait(50);
    for (const width of [320, 768, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:width<600});
      const card=await client.evaluate(`(() => {
        const button=${offerButton},article=button.closest('article'),title=article.querySelector('p'),windowRow=${windowRow};
        const titleBox=title.getBoundingClientRect(),buttonBox=button.getBoundingClientRect(),rowBox=windowRow.getBoundingClientRect();
        return {overflow:document.documentElement.scrollWidth>innerWidth||article.scrollWidth>article.clientWidth,
          titleFits:title.scrollWidth<=title.clientWidth+1&&title.scrollHeight<=title.clientHeight+1,
          height:buttonBox.height, bottom:buttonBox.top>=rowBox.bottom, beside:buttonBox.left>=titleBox.right-1,
          original:article.querySelector('[aria-label="Original price 20"]')?.textContent,
          discount:article.innerText.includes('30% off')};
      })()`);
      assert.equal(card.overflow,false);
      assert.equal(card.titleFits,true);
      assert.equal(card.original,'20');
      assert.equal(card.discount,true);
      assert(card.height>=44);
      assert(width===320?card.bottom:card.beside, `Accessory price and action stay readable at ${width}px`);
      const shot=await client.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(`/tmp/dbc-checkout-accessory-layout-${width}.png`,Buffer.from(shot.data,'base64'));
    }
    await client.evaluate(`window.added=false;window.releaseAdd=null;window.holdAdd=true;${offerButton}.click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('Boolean(window.releaseAdd)');attempt++)await wait(30);
    await client.evaluate(`window.noOffers=true;window.refreshOffers()`);
    for(let attempt=0;attempt<100&&await client.evaluate(`!!${offerButton}`);attempt++)await wait(30);
    await client.evaluate('window.releaseAdd()');
    for(let attempt=0;attempt<100&&!await client.evaluate(`Boolean(document.querySelector('[role="alert"]'))`);attempt++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent`),/offer changed before it could be added/i);
    assert.match(await client.evaluate('document.body.innerText'),/no accessory offers for these dates/i);
    assert.equal(await client.evaluate(`Boolean(window.added)||!document.querySelector('#checkout-pay').disabled`),false,"An offer disappearing during the queued add leaves the basket and payment gate unchanged");
    await client.evaluate(`window.noOffers=false;window.refreshOffers();const savedTimeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>savedTimeout(fn,ms===45000?100:ms,...args)`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!${offerButton}`);attempt++)await wait(30);
    await client.evaluate(`window.releaseAdd=null;window.holdAdd=true;${offerButton}.click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`${offerButton}.textContent.includes('Checking')`);attempt++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent`),/basket update is taking longer/i);
    assert(await client.evaluate(`${offerButton}.disabled`),"A slow add cannot be duplicated while the original is in flight");
    await client.evaluate('window.releaseAdd()');
    for(let attempt=0;attempt<100&&await client.evaluate(`${offerButton}.disabled`);attempt++)await wait(30);
    assert.equal(await client.evaluate('Boolean(window.added)'),false,"An operation that has not dispatched cannot start after its deadline");
    await client.evaluate(`window.holdCommittedAdd=true;${offerButton}.click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`${offerButton}.textContent.includes('Checking')`);attempt++)await wait(30);
    assert(await client.evaluate(`${offerButton}.disabled && Boolean(window.releaseCommit)`),"The same pending operation is tracked after dispatch");
    await client.evaluate('window.releaseCommit()');
    for(let attempt=0;attempt<100&&!await client.evaluate('Boolean(window.added)');attempt++)await wait(30);
    assert(await client.evaluate(`Boolean(window.added)&&!document.querySelector('[role="alert"]')`),"A late confirmed update clears the warning instead of submitting another accessory");
    console.log('PASS accessory query isolation: checkout remains visible and payment gated, errors logged, retries recover without changing dates, stale adds are discarded. Synthetic browser only.');
  } finally { if(client)client.close();if(chrome.exitCode===null&&chrome.signalCode===null){process.kill(-chrome.pid,'SIGTERM');await new Promise(resolve=>chrome.once('exit',resolve));}server.close();await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:30,retryDelay:200}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
