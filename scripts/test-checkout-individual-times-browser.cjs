const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-individual-times-'));
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{CartItemTimes}from'./src/components/cart/CartItemTimes';const sameDay=location.search.includes('same-day');const initial={key:'camera',listingId:'camera',title:'Camera | Search tags: FX 3, cinema',start:'2030-11-06',end:sameDay?'2030-11-06':'2030-11-07',days:sameDay?1:2,total:200,deposit:0,...(sameDay?{pickupTime:'11:00',returnTime:'13:00'}:{})};function Fixture(){const[item,setItem]=useState(initial);const[email,setEmail]=useState('guest@example.com');window.changeEmail=setEmail;window.cart={items:[item],membership:null,promo:null,async updateDatesAsync(key,start,end,total,pickupTime,returnTime,notice){setItem({...item,start,end,total,pickupTime,returnTime});window.saved={pickupTime,returnTime,total,notice}}};return <CartItemTimes item={item} customerEmail={email} initiallyExpanded/>}createRoot(document.getElementById('root')).render(<Fixture/>);`;
  const modules = {
    'next/link': `import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
    'convex/react': `export const useQuery=()=>({stockStatus:'fresh',available:1,pickupSlots:['09:00','10:00','11:00'],returnSlots:['10:00','12:00','13:00'],validPairs:[{pickupTime:'09:00',returnTime:'10:00'},{pickupTime:'10:00',returnTime:'12:00'},{pickupTime:'11:00',returnTime:'13:00'}]});export const useConvex=()=>({query:async()=>null});export const useAction=()=>async args=>{window.quotes=(window.quotes||0)+1;window.lastQuote=args;if(window.delayQuote)await new Promise(resolve=>window.resolveQuote=resolve);return{items:args.items.map(item=>({...item,total:180}))}}`,
    '@cvx/_generated/api': `export const api={checkout:{priceQuote:'quote'},availability:{forTimeSlots:'slots'}}`,
    './CartProvider': `export const useCart=()=>window.cart`,
    '@/components/account/AccountProvider': `export const useAccount=()=>({token:null,me:null})`,
    '@/components/SmartImage': `export function SmartImage(){return null}`,
    '@/lib/site': `export const PICKUP_SLOTS=['09:00','10:00','11:00','12:00','13:00']`,
  };
  await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},outfile:path.join(directory,'fixture.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},alias:{'@':path.join(root,'src')},plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(next\/link|convex\/react|@cvx\/_generated\/api|\.\/CartProvider|@\/components\/account\/AccountProvider|@\/components\/SmartImage|@\/lib\/site)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:modules[args.path]}))}}]});
  const server = http.createServer((request,response) => {
    if (request.url === '/fixture.js') { response.setHeader('Content-Type','text/javascript'); response.end(fs.readFileSync(path.join(directory,'fixture.js'))); }
    else if (request.url === '/fixture.css') { response.setHeader('Content-Type','text/css'); response.end(fs.readFileSync(path.join(directory,'fixture.css'))); }
    else response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script>window.addEventListener("error",event=>{window.fixtureError=event.error?.stack||event.message})</script><script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const profile = path.join(directory,'chrome');
  const chrome = spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let browser;
  try {
    for(let attempt=0;attempt<100&&!fs.existsSync(path.join(profile,'DevToolsActivePort'));attempt++) await wait(100);
    process.env.DBC_CDP_URL='http://127.0.0.1:'+fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];
    browser=await connect(); await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable');
    async function until(expression){for(let attempt=0;attempt<100;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error('Timed out: '+expression+'; error: '+await browser.evaluate('window.fixtureError || document.body.innerText'))}
    async function select(index,time){await browser.evaluate(`document.querySelectorAll('[role=combobox]')[${index}].click()`);await until(`!!document.querySelector('[role=listbox]')`);await browser.evaluate(`[...document.querySelectorAll('[role=option]')].find(node=>node.textContent==='${time}').click()`)}
    for(const first of ['pickup','return']){
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${first}`});await until(`document.querySelectorAll('[role=combobox]').length===2`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-checkout-item-times] [title]').getAttribute('title')`),'Camera','Item times show the clean display title, including its tooltip');
      await select(first==='pickup'?0:1,first==='pickup'?'10:00':'12:00');
      await until(first==='pickup'?`window.saved?.pickupTime==='10:00'`:`window.saved?.returnTime==='12:00'`);
      assert.equal(await browser.evaluate('window.quotes||0'),0,'A partial selection does not pretend to have an authoritative updated price');
      await select(first==='pickup'?1:0,first==='pickup'?'12:00':'10:00');
      await until(`window.saved?.pickupTime==='10:00'&&window.saved?.returnTime==='12:00'&&window.saved.total===180`);
      assert.equal(await browser.evaluate('window.quotes'),1,'A completed time pair is priced by checkout before saving');
      assert.equal(await browser.evaluate('window.lastQuote.items[0].title'),'Camera | Search tags: FX 3, cinema','The original listing title remains unchanged in the pricing request');
      assert.equal(await browser.evaluate('window.lastQuote.customerEmail'),'guest@example.com','Time changes use the guest checkout email');
    }
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?same-day`});await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(1,'10:00');
    await until(`window.saved?.pickupTime==='09:00'&&window.saved?.returnTime==='10:00'`);
    assert.match(await browser.evaluate('window.saved.notice'),/Pickup moved to 09:00/, 'The renter is told that pickup moved to an available earlier time');
    assert.equal(await browser.evaluate('window.quotes'),1,'The adjusted pair receives an authoritative price before saving');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?race`});await until(`document.querySelectorAll('[role=combobox]').length===2`);
    await select(0,'10:00');await until(`window.saved?.pickupTime==='10:00'`);
    await browser.evaluate('window.delayQuote=true');await select(1,'12:00');await until('!!window.resolveQuote');
    await browser.evaluate(`window.changeEmail('other@example.com')`);await wait(100);await browser.evaluate('window.resolveQuote()');
    await until(`document.body.innerText.includes('Your checkout details changed')`);
    assert.notEqual(await browser.evaluate('window.saved?.total'),180,'An old email quote cannot overwrite the basket');
    console.log('PASS individual checkout times: pickup-first and return-first partial choices persist and the completed pair is repriced.');
  } finally {
    if(browser)browser.close();if(chrome.exitCode===null){const stopped=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await stopped}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
