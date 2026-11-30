const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{useCartStockCheck}from'./src/components/cart/useCartStockCheck';import{CartStockNotice}from'./src/components/cart/CartStockNotice';function App(){const[date,setDate]=useState('2030-01-01');const stock=useCartStockCheck([{listingId:'item',start:date,end:date,pickupTime:'09:00',returnTime:'17:00'}]);window.stock=stock;window.changeDate=setDate;return <div data-ready={stock.ready} data-value={String(stock.lineAvailability?.[0]?.ok)}>{date}<CartStockNotice ready={stock.ready} checking={stock.checking} error={stock.error} onRetry={()=>void stock.recheck()}/></div>}createRoot(document.getElementById('root')).render(<App/>);`;
  const result = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/dates|@\/lib\/demandTracking)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',resolveDir:root,contents:args.path==='convex/react'?`import{useState,useEffect}from'react';export function useQuery(){const[value,setValue]=useState(window.live);useEffect(()=>{window.setLive=value=>{window.live=value;setValue(value)}},[]);return value}export const useAction=()=>window.refresh;export const useMutation=()=>async()=>{};`:args.path==='@cvx/_generated/api'?`export const api={analytics:{track:'track'},sync:{refreshCartStock:'refresh'},availability:{forCartLines:'live'}};`:args.path==='@/lib/dates'?`export const dayMs=x=>Date.parse(x+'T00:00:00Z');`:`export async function recordUnavailableDemand(){}` }));
  }}]});
  const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(result.outputFiles[0].text)}response.end(`<!doctype html><div id="root"></div><script>const row=ok=>({ok,available:ok?1:0,demanded:1});window.live={grouped:{item:row(false)},lines:[row(false)]};window.calls=[];window.refresh=args=>new Promise(resolve=>window.calls.push({args,resolve}));window.resolve=(index,ok)=>window.calls[index].resolve({checkedAt:Date.now(),availability:{item:row(ok)},lines:[row(ok)]});window.update=ok=>window.setLive({grouped:{item:row(ok)},lines:[row(ok)]});</script><script src="/bundle.js"></script>`)});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stock-recovery-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let browser;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    const until=async expression=>{for(let attempt=0;attempt<100;attempt++){if(await browser.evaluate(expression))return;await wait(50)}throw Error(`Timed out: ${expression}`)};
    await until('window.calls?.length===1');await browser.evaluate('window.resolve(0,false)');await until('window.stock?.ready && window.stock.lineAvailability?.[0]?.ok===false');
    await browser.evaluate('window.update(true)');await until('window.calls.length===2');assert.equal(await browser.evaluate('window.stock.ready'),false,'A live recovery must not bypass the fresh receipt');
    await browser.evaluate('window.update(false);window.resolve(1,true)');await until('window.stock.ready');assert.equal(await browser.evaluate('window.stock.lineAvailability[0].ok'),false,'A fresh receipt cannot override a newer live unavailability');
    await browser.evaluate('window.update(true)');await until('window.calls.length===3');await browser.evaluate('window.resolve(2,true)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===true');
    await browser.evaluate('window.update(false)');await until('window.stock.lineAvailability[0].ok===false');assert.equal(await browser.evaluate('window.calls.length'),3,'New unavailability blocks immediately without waiting for a refresh');
    await browser.evaluate('window.update(true)');await until('window.calls.length===4');await browser.evaluate("window.changeDate('2030-01-02')");await until('window.calls.length===5');await browser.evaluate('window.resolve(4,false)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===false');await browser.evaluate('window.resolve(3,true)');await wait(100);assert.equal(await browser.evaluate('window.stock.lineAvailability[0].ok'),false,'An older request cannot overwrite the new basket receipt');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});await until('window.calls?.length===1 && !!window.setLive');await browser.evaluate('window.update(true)');await wait(100);assert.equal(await browser.evaluate('window.calls.length'),1,'A stock recovery waits for the existing request rather than racing it');await browser.evaluate('window.resolve(0,false)');await until('window.calls.length===2');assert.equal(await browser.evaluate('window.stock.ready'),false,'The recovered stock remains blocked until the follow-up receipt arrives');await browser.evaluate('window.resolve(1,true)');await until('window.stock.ready && window.stock.lineAvailability[0].ok===true');
    await browser.evaluate('window.update(null)');await until('window.stock.error && !window.stock.ready');
    assert.match(await browser.evaluate('document.querySelector("[data-testid=cart-stock-check]").innerText'),/Availability could not be checked.*Try again/s,'Unknown stock offers retry without falsely declaring it unavailable');
    await browser.evaluate('document.querySelector("[data-testid=cart-stock-check] button").click()');await until('window.calls.length===3');
    await browser.evaluate('window.update(true);window.resolve(2,true)');await until('window.calls.length===4');await browser.evaluate('window.resolve(3,true)');await until('window.stock.ready && !window.stock.error');
    console.log('PASS reactive stock recovery: availability restoration rechecks, current unavailability blocks immediately, and stale basket responses cannot unblock checkout. Synthetic browser fixture.');
  } finally {if(browser)await browser.close();if(chrome.exitCode===null){chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve))}server.close();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:150})}
})().catch(error=>{console.error(error);process.exitCode=1});
