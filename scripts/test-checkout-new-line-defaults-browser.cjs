const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const fixture = path.join(__dirname, 'test-checkout-individual-times-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function replaceSection(start, end, replacement) {
  const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw Error('Individual checkout fixture changed');
  source = source.slice(0, from) + replacement + source.slice(to);
}
replaceSection('  const entry = `', '  const modules = {', `  const entry = \`import React,{useState,useRef} from 'react';import{createRoot}from'react-dom/client';import{CartItemTimes}from'./src/components/cart/CartItemTimes';import{cartReplacementSnapshot}from'./shared/cartReplacementSet';const line=(key,pickupTime,returnTime)=>({key,listingId:key,title:key,start:'2030-11-06',end:'2030-11-07',days:2,total:200,deposit:0,pickupTime,returnTime});function Fixture(){const[items,setItems]=useState([line('old','09:00','12:00'),line('new')]);const latest=useRef(items);latest.current=items;window.changeBasket=()=>{latest.current=[...latest.current,line('added','09:00','12:00')];setItems(latest.current)};window.cart={items,membership:null,promo:null,async updateDatesAsync(key,start,end,total,pickupTime,returnTime,notice,options){if(options.expectedBasket!==cartReplacementSnapshot(latest.current))throw Error('Your basket changed');latest.current=latest.current.map(line=>line.key===key?{...line,start,end,total,pickupTime,returnTime}:line);setItems(latest.current)}};return items.map(item=><CartItemTimes key={item.key} item={item} initiallyExpanded quoteEnabled defaultTimes={{pickupTime:'10:00',returnTime:'13:00'}}/>)}createRoot(document.getElementById('root')).render(<Fixture/>);\`;
`);
replaceSection('  const modules = {', '  await esbuild.build(', `  const modules = {
    'convex/react': \`export const useQuery=()=>({stockStatus:'fresh',available:1,pickupSlots:['10:00'],returnSlots:['13:00'],validPairs:[{pickupTime:'10:00',returnTime:'13:00'}]});export const useConvex=()=>({query:async(ref,args)=>{window.stockCalls=(window.stockCalls||0)+1;window.lastStock=args;return window.blockStock?{stockStatus:'fresh',available:0,validPairs:[]}:{stockStatus:'fresh',available:1,validPairs:[{pickupTime:'10:00',returnTime:'13:00'}]}}});export const useAction=()=>async args=>{window.quoteCalls=(window.quoteCalls||0)+1;if(window.holdQuote)await new Promise(resolve=>window.releaseQuote=resolve);return{items:args.items.map(item=>({...item,total:180}))}}\`,
    '@cvx/_generated/api': \`export const api={checkout:{priceQuote:'quote'},availability:{forTimeSlots:'slots'}}\`,
    './CartProvider': \`export const useCart=()=>window.cart\`,
    '@/components/account/AccountProvider': \`export const useAccount=()=>({token:null,me:null})\`,
    '@/components/SmartImage': \`export function SmartImage(){return null}\`,
    'next/link': \`export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}\`,
    '@/lib/site': \`export const PICKUP_SLOTS=['09:00','10:00','12:00','13:00']\`,
  };
`);
replaceSection('    for (const [scenario, labels] of [', "    console.log('PASS individual checkout times:", `
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:'window.blockStock=true'});
    await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/\`});
    await until(\`document.body?.innerText.includes('default times are unavailable')\`);
    assert.equal(await browser.evaluate(\`window.cart.items[1].pickupTime\`),undefined,'Unavailable default is never applied');
    assert.equal(await browser.evaluate(\`window.quoteCalls||0\`),0,'Unavailable stock never triggers a price quote');
    await browser.evaluate(\`window.blockStock=false;[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry default times').click()\`);
    await until(\`window.cart.items[1].pickupTime==='10:00'\`);
    assert.equal(await browser.evaluate(\`window.cart.items[0].pickupTime\`),'09:00','Existing individual times remain unchanged');
    assert.equal(await browser.evaluate(\`window.lastStock.items.length\`),1,'The stock request includes the rest of the basket');
    assert.equal(await browser.evaluate(\`window.quoteCalls\`),1,'The whole basket is quoted before applying defaults');
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:'window.blockStock=false;window.holdQuote=true'});
    await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/?stale\`});
    await until(\`typeof window.releaseQuote==='function'\`);
    await browser.evaluate(\`window.changeBasket()\`);
    assert.equal(await browser.evaluate(\`window.cart.items[1].pickupTime\`),undefined,'No default is committed while its quote is pending');
    await browser.evaluate(\`window.holdQuote=false;window.releaseQuote()\`);
    await until(\`window.quoteCalls>=2&&window.cart.items[1].pickupTime==='10:00'\`);
    assert.equal(await browser.evaluate(\`window.lastStock.items.length\`),2,'Stale quote causes a fresh stock check of the changed basket');
    assert.equal(await browser.evaluate(\`window.cart.items[0].pickupTime\`),'09:00','Stale recovery never changes existing individual clocks');
    console.log('PASS new-line defaults: fresh stock, full quote, unavailable retry and preservation of individual times');
    return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
