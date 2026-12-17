const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
const mockedDraft = source.split('\n').find(line => line.includes('"@/lib/checkoutDraft":'));
if (!mockedDraft) throw Error('Checkout draft fixture changed.');
source = source.replace(mockedDraft + '\n', '');
const mockedDuration = source.split('\n').find(line => line.includes('"../../../shared/rentalDuration":'));
if (!mockedDuration) throw Error('Checkout duration fixture changed.');
source = source.replace(mockedDuration + '\n', '');
const notifyMarker = 'const notify=()=>{window.__cartLines=lines;listeners.forEach(listener=>listener())};export function useCart()';
if (!source.includes(notifyMarker)) throw Error('Checkout cart fixture changed.');
source = source.replace(notifyMarker, 'const notify=()=>{window.__cartLines=lines;listeners.forEach(listener=>listener())};window.__setLines=next=>{lines=next;notify()};export function useCart()');
const restoreLines = ':[{...item},{...lens}];window.__cartLines=lines;';
if (!source.includes(restoreLines)) throw Error('Checkout basket fixture changed.');
source = source.replace(restoreLines, ":(JSON.parse(sessionStorage.getItem('dbc_fixture_resume_lines')||'null')??[{...item},{...lens}]);window.__cartLines=lines;");
const cartModule = '"@/components/cart/CartProvider":`import React from \'react\';';
const mockSharedUpdate = 'lines=lines.map((line,index)=>({...line,pickupTime,returnTime,total:totals[index]}));notify()';
if (!source.includes(cartModule) || !source.includes(mockSharedUpdate)) throw Error('Checkout shared-time cart fixture changed.');
source = source.replace(cartModule, cartModule + "import{applySharedTimePair}from './shared/checkoutTimeSelection';")
  .replace(mockSharedUpdate, 'lines=applySharedTimePair(lines,totals,pickupTime,returnTime);notify()');
const convexRead = 'useConvex=()=>({query:async()=>null})';
if (!source.includes(convexRead)) throw Error('Checkout stock-query fixture changed.');
source = source.replace(convexRead, "useConvex=()=>({query:async(ref,args)=>window.__query(ref,args)})");
const manualToggleStart = source.indexOf("  await browser.evaluate(`(()=>{const query=window.__query;window.__query=(ref,args)=>");
const manualToggleEnd = source.indexOf('  for(const width of [320,390,430,768])', manualToggleStart);
if (manualToggleStart < 0 || manualToggleEnd < 0) throw Error('Shared-time setup fixture changed.');
source = source.slice(0, manualToggleStart) + source.slice(manualToggleEnd);
const marker = "  await browser.evaluate(`(()=>{const query=window.__query;window.__savedQuery=query;";
const index = source.indexOf(marker);
if (index < 0 || source.indexOf(marker, index + marker.length) !== -1) throw Error('Shared-time browser fixture changed.');
source = source.slice(0, index) + `
  await until(\`!document.querySelector('[data-testid="checkout-shared-times"]').checked\`,'An applied shared pair switches to individual editing');
  assert.match(await browser.evaluate(\`document.body.innerText\`),/Times applied to all items.*adjust each item separately/i,'Checkout explains that the shared times were applied and can be edited per item');
  await browser.evaluate(\`(()=>{const query=window.__query;window.__independentQuery=query;window.__query=(ref,args)=>{const result=query(ref,args);return ref==='availability.forTimeSlots'?{...result,stockStatus:'fresh'}:result};const row=document.querySelector('[data-checkout-item-times]');if(row.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')!=='true')row.querySelector('button[aria-expanded]').click()})()\`);
  await until(\`!!document.querySelector('[data-checkout-item-times] [role="combobox"]:not([disabled])')\`,'Individual time stock is ready');
  await browser.evaluate(\`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()\`);
  await until(\`!!document.querySelector('[role="listbox"]')\`,'Individual pickup picker opens');
  await browser.evaluate(\`[...document.querySelectorAll('[role="option"]')].find(option=>option.textContent.trim()==='09:00').click()\`);
  await until(\`window.__cartLines[0].pickupTime==='09:00'\`,'Individual change is saved');
  assert.equal(await browser.evaluate(\`window.__cartLines[1].pickupTime\`),'10:00','Individual edit never changes the other item');
  await browser.evaluate(\`(()=>{
    const query=window.__query;
    window.__query=(ref,args)=>ref==='availability.forTimeSlots'
      ? {...query(ref,args),stockStatus:'fresh',available:true,validPairs:[{pickupTime:'10:00',returnTime:'12:00'}]}
      : query(ref,args);
    const [existing]=window.__cartLines;
    window.__setLines([...window.__cartLines,{...existing,key:'newly-added-third-item',listingId:'listing-third',title:'Third item',pickupTime:undefined,returnTime:undefined}]);
  })()\`);
  await until(\`window.__cartLines[2]?.pickupTime==='10:00'&&window.__cartLines[2]?.returnTime==='12:00'\`,'A new item is quoted and inherits the original default times');
  assert.deepEqual(await browser.evaluate(\`window.__cartLines.map(line=>[line.pickupTime,line.returnTime])\`),[['09:00','12:00'],['10:00','12:00'],['10:00','12:00']],'The new item inherits the shared pair while the manual override stays intact');
  await browser.evaluate(\`(()=>{
    const query=window.__query, action=window.__action;
    window.__query=(ref,args)=>ref==='availability.forTimeSlots'
      ? {...query(ref,args),stockStatus:'fresh',available:true,returnSlots:['09:00','10:00','12:00'],returnBoundarySlots:['09:00','10:00','12:00']}
      : query(ref,args);
    window.__action=ref=>async args=>{
      const result=await action(ref)(args);
      if(ref!=='checkout.priceQuote')return result;
      const items=result.items.map(item=>item.listingId==='listing-camera'?{...item,total:item.returnTime==='09:00'?100:200}:item);
      const subtotal=items.reduce((sum,item)=>sum+item.total,0);
      return {...result,items,subtotal,combinedTotalDue:subtotal};
    };
    window.__beforeClockEdit=action;
  })()\`);
  for(const [clock,days,total] of [['09:00',1,100],['10:00',2,200]]) {
    await browser.evaluate(\`(()=>{const row=document.querySelector('[data-checkout-item-times]');if(row.querySelector('button[aria-expanded]').getAttribute('aria-expanded')!=='true')row.querySelector('button[aria-expanded]').click()})()\`);
    await until(\`document.querySelector('[data-checkout-item-times] [role="combobox"][id$="-return"]')?.disabled===false\`,'Individual return picker is enabled');
    await browser.evaluate(\`document.querySelector('[data-checkout-item-times] [role="combobox"][id$="-return"]').click()\`);
    await until(\`!!document.querySelector('[role="listbox"]')\`,'Individual return picker opens');
    await browser.evaluate(\`[...document.querySelectorAll('[role="option"]')].find(option=>option.textContent.trim()===\${JSON.stringify(clock)}).click()\`);
    await until(\`window.__cartLines[0].returnTime===\${JSON.stringify(clock)}&&window.__cartLines[0].total===\${total}\`,'The edited line records the new exact-hour quote');
    await until(\`[...document.querySelectorAll('[role="status"][aria-live="polite"]')].some(node=>node.textContent.includes('now \${days} rental day'))\`,'Checkout announces the change in billable duration even when it closes the picker');
    assert.deepEqual(await browser.evaluate(\`window.__cartLines.slice(1).map(line=>[line.pickupTime,line.returnTime])\`),[['10:00','12:00'],['10:00','12:00']],'Crossing the 24-hour boundary changes only the edited line');
  }
  await browser.evaluate(\`window.__action=window.__beforeClockEdit\`);
  await browser.evaluate(\`window.__query=window.__independentQuery;window.__setLines(window.__cartLines.filter(line=>line.listingId!=='listing-third'))\`);
  await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').click()\`);
  const previousKeys = await browser.evaluate(\`window.__cartLines.map(line=>line.key)\`);
  await browser.evaluate(\`(()=>{const row=document.querySelector('[data-checkout-item-times]');if(row.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')!=='true')row.querySelector('button[aria-expanded]').click()})()\`);
  await until(\`!!document.querySelector('[data-checkout-item-times] [role="combobox"]:not([disabled])')\`,'Re-enabled shared picker is ready');
  await browser.evaluate(\`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()\`);
  await until(\`!!document.querySelector('[role="listbox"]')\`,'Re-enabled shared pickup opens');
  await browser.evaluate(\`[...document.querySelectorAll('[role="option"]')].find(option=>option.textContent.trim()==='10:00').click()\`);
  await until(\`window.__cartLines.every(line=>line.pickupTime==='10:00')\`,'Explicitly shared change applies to both items');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`),true,'Explicitly re-enabled shared mode stays enabled');
  await browser.evaluate(\`(()=>{const query=window.__query;window.__query=(ref,args)=>ref==='availability.forCheckoutTimeSlots'?{stockStatus:'fresh',pickupSlots:['10:00','11:00'],pickupBoundarySlots:['10:00','11:00'],returnSlots:['12:00','14:00','20:00'],returnBoundarySlots:['12:00','14:00','20:00'],validPairs:[{pickupTime:'11:00',returnTime:'20:00'},{pickupTime:'11:00',returnTime:'14:00'},{pickupTime:'10:00',returnTime:'12:00'}]}:query(ref,args);window.__setLines(window.__cartLines.map(line=>({...line})))})()\`);
  await browser.evaluate(\`(()=>{const button=document.querySelector('[data-checkout-item-times] button[aria-expanded]');if(button?.getAttribute('aria-expanded')!=='true')button?.click()})()\`);
  await until(\`!!document.querySelector('[data-checkout-item-times] [role="combobox"]:not([disabled])')\`,'Shared alternative times are ready');
  await browser.evaluate(\`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()\`);
  await until(\`!!document.querySelector('[role="listbox"]')\`,'Shared alternative picker opens');
  await browser.evaluate(\`[...document.querySelectorAll('[role="option"]')].find(option=>option.textContent.trim()==='11:00').click()\`);
  await until(\`window.__cartLines.every(line=>line.pickupTime==='11:00'&&line.returnTime==='14:00')\`,'Shared edit chooses the closest compatible return for every item');
  assert.notDeepEqual(await browser.evaluate(\`window.__cartLines.map(line=>line.key)\`), previousKeys,'The real cart operation regenerates keys when times are edited');
  assert.equal(await browser.evaluate(\`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.items.every(line=>line.pickupTime==='11:00'&&line.returnTime==='14:00'))\`),true,'Checkout reprices the closest pair before updating the kit');
  await browser.evaluate(\`sessionStorage.setItem('dbc_fixture_resume_lines',JSON.stringify(window.__cartLines))\`);
  await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/checkout?resumed-shared-mode\`});
  await until(\`!!window.__cartLines&&!!document.querySelector('[data-testid="checkout-shared-times"]')\`,'Resumed schedule is rendered');
  await wait(250);
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`),true,'Returning to the same basket preserves a manually enabled shared schedule');
  assert.equal(await browser.evaluate(\`window.__cartLines.every(line=>line.pickupTime==='11:00'&&line.returnTime==='14:00')\`),true,'The resume preference leaves saved item times untouched');
  await browser.evaluate(\`(()=>{
    document.querySelector('[data-testid="checkout-shared-times"]').click();
    const [alreadyScheduled,{pickupTime,returnTime,...unscheduled}]=window.__cartLines;
    sessionStorage.setItem('dbc_fixture_resume_lines',JSON.stringify([alreadyScheduled,unscheduled]));
  })()\`);
  await wait(250);
  await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/checkout?resumed-individual-mode\`});
  await until(\`!!window.__cartLines&&!!document.querySelector('[data-testid="checkout-shared-times"]')\`,'Resumed individual schedule is rendered');
  await wait(250);
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`),false,'An explicit individual schedule stays off even when the resumed basket has a missing time');
  assert.deepEqual(await browser.evaluate(\`window.__cartLines.map(line=>[line.pickupTime||null,line.returnTime||null])\`),[['11:00','14:00'],[null,null]],'Resuming individual editing does not apply or overwrite any rental times');
  await browser.evaluate(\`sessionStorage.setItem('dbc_fixture_resume_lines',JSON.stringify(window.__cartLines.map(line=>({...line,end:'2030-11-09'}))))\`);
  await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/checkout?resumed-changed-windows\`});
  await until(\`!!window.__cartLines&&!!document.querySelector('[data-testid="checkout-shared-times"]')\`,'Schedule for changed dates is rendered');
  await wait(250);
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-shared-times"]').checked\`),true,'The previous explicit schedule mode does not override the default on a different rental window');
  await browser.evaluate(\`window.__oldLines=window.__cartLines.map(({pickupTime,returnTime,...line})=>line);window.__setLines([])\`);
  await until(\`!document.querySelector('[data-testid="checkout-shared-times"]')\`,'Empty basket renders');
  await browser.evaluate(\`window.__setLines(window.__oldLines)\`);
  await until(\`document.querySelector('[data-testid="checkout-shared-times"]')?.checked\`,'Fresh basket returns to default shared scheduling');
  assert.equal(await browser.evaluate(\`window.__cartLines.some(line=>line.pickupTime||line.returnTime)\`),false,'The previous basket does not leak its clocks into a fresh basket');
  console.log('PASS checkout shared defaults, independent edits and overnight 24-hour price changes');
  return;
` + source.slice(index);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
