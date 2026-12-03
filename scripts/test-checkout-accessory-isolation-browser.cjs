const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync('scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + '\nreturn connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const bundle = await esbuild.build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{CheckoutAccessoryOffers}from'./src/components/checkout/CheckoutAccessoryOffers';function App(){const[date,setDate]=useState('2030-11-06');window.changeDate=setDate;return <main><input id="checkout-email"/><button id="checkout-pay" disabled>Pay</button><CheckoutAccessoryOffers items={[{listingId:'synthetic-kit',title:'Kit',start:date,end:date,pickupTime:'09:00',returnTime:'18:00'}]}/></main>}createRoot(document.getElementById('root')).render(<App/>);` }, bundle: true, write: false, plugins: [{ name: 'fixture', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/cart\/CartProvider|@\/components\/SmartImage|@\/lib\/pricing|@\/lib\/dates)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', contents: args.path === 'convex/react' ? `export const useQuery=()=>{if(window.failOffers)throw Error('synthetic query unavailable');return {offers:[],percent:30}};` : args.path.includes('_generated/api') ? `export const api={liveRecommendations:{checkoutAccessoryOffers:'offers'}};` : args.path.includes('CartProvider') ? `export const useCart=()=>({add:()=>{window.added=true}});` : args.path.includes('SmartImage') ? `export const SmartImage=()=>null;` : args.path.includes('pricing') ? `export const formatGbp=x=>String(x);` : `export const dayMs=x=>Date.parse(x+'T00:00:00Z');export const rentalDayMs=x=>Date.parse(String(x).slice(0,10)+'T00:00:00Z');` }));
  } }] });
  const server = http.createServer((request, response) => { if (request.url === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(bundle.outputFiles[0].text); } response.end('<div id="root"></div><script>window.failOffers=true;window.added=false</script><script src="/bundle.js"></script>'); });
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
    await client.evaluate(`window.failOffers=false;window.changeDate('2030-11-07')`);await wait(100);
    assert.equal(await client.evaluate(`document.body.textContent.includes('Accessory offers are temporarily unavailable')`),false,'new basket scope retries the optional query');
    console.log('PASS accessory query isolation: checkout remains visible and payment gated, errors logged, new basket scope retries. Synthetic browser only.');
  } finally { if(client)client.close();if(chrome.exitCode===null&&chrome.signalCode===null){process.kill(-chrome.pid,'SIGTERM');await new Promise(resolve=>chrome.once('exit',resolve));}server.close();await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:30,retryDelay:200}); }
})().catch(error=>{console.error(error);process.exitCode=1;});
