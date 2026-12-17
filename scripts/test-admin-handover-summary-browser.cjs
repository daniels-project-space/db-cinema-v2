const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild'), postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-summary-'));
  const booking = {fulfilment:'delivery',deliveryLegs:'one_way',address:'Floor 17, The Extremely Long Production Company Building, 123 North Street, London, WC2N 5EJ',lineItems:[{title:'Sony FX3 camera',qty:2,start:Date.UTC(2027,0,4),end:Date.UTC(2027,0,5),pickupTime:'09:00',returnTime:'18:00'},{title:'Very long cinema lens listing that must wrap inside the panel',qty:1,start:Date.UTC(2027,0,4),end:Date.UTC(2027,0,6),pickupTime:'10:00',returnTime:'17:00'}]};
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {AdminHandoverSummary} from './src/components/admin/AdminHandoverSummary';const booking=${JSON.stringify(booking)};if(location.search.includes('shared')){booking.lineItems=booking.lineItems.slice(0,1);booking.deliveryLegs='round_trip';}if(location.search.includes('clock-change')){booking.lineItems=[{...booking.lineItems[0],start:Date.UTC(2027,2,28),end:Date.UTC(2027,2,28),pickupTime:'01:30'}];}if(location.search.includes('inline'))booking.address='123 North Street London WC2N 5EJ';if(location.search.includes('postcode-only')){booking.address='WC2N 5EJ';booking.deliveryLegs='round_trip';}if(location.search.includes('ambiguous'))booking.address='123 North Street, WC2N 5EJ, previously SW1A 1AA';Object.defineProperty(navigator,'clipboard',{value:{writeText:async address=>{if(window.__denyClipboard)throw new Error('Clipboard unavailable');window.__copiedAddress=address;}}});createRoot(document.getElementById('root')).render(<AdminHandoverSummary booking={booking} pickupAddress="The Grand Building, Trafalgar Square, London, WC2N 5EJ" pickupInstructions="Meet outside Waterstones at the confirmed time."/>);`;
  await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},outfile:path.join(directory,'fixture.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
  const css=(await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})).css;
  const server=http.createServer((request,response)=>{if(request.url==='/fixture.js'){response.setHeader('Content-Type','application/javascript');response.end(fs.readFileSync(path.join(directory,'fixture.js')))}else if(request.url==='/fixture.css'){response.setHeader('Content-Type','text/css');response.end(css)}else{response.setHeader('Content-Type','text/html');response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="background:#111;color:white"><main id="root" style="padding:8px"></main><script src="/fixture.js"></script>')}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let client, browser;
  try {
    if(!process.env.DBC_CDP_URL){const profile=path.join(directory,'chrome');browser=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--disable-background-networking','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:'ignore'});const portFile=path.join(profile,'DevToolsActivePort');for(let attempt=0;attempt<100&&!fs.existsSync(portFile);attempt++)await wait(100);if(!fs.existsSync(portFile))throw Error('Temporary Chrome did not start');process.env.DBC_CDP_URL=`http://127.0.0.1:${fs.readFileSync(portFile,'utf8').split('\n')[0]}`;}
    client=await connect('about:blank');await client.cmd('Page.enable');await client.cmd('Runtime.enable');
    for(const device of [{name:'rail',width:280,height:900},{name:'mobile',width:390,height:900}]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{...device,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="admin-handover-summary"]')`);attempt++)await wait(50);
      const result=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="admin-handover-summary"]');const boxes=[...card.querySelectorAll('address,p')].map(node=>node.getBoundingClientRect());return {text:card.innerText,overflow:document.documentElement.scrollWidth>innerWidth||card.scrollWidth>card.clientWidth,overlap:boxes.some((box,index)=>boxes.slice(index+1).some(other=>box.width&&box.height&&other.width&&other.height&&box.left<other.right-1&&box.right>other.left+1&&box.top<other.bottom-1&&box.bottom>other.top+1))}})()`);
      assert.match(result.text,/4 Jan 2027 · 09:00/);assert.match(result.text,/5 Jan 2027 · 18:00/);assert.match(result.text,/123 North Street/);assert.match(result.text,/WC2N 5EJ/);assert.equal(result.overflow,false,`${device.name} overflows`);assert.equal(result.overlap,false,`${device.name} text overlaps`);
      assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-delivery-address"]').innerText`),/WC2N 5EJ/,'A standalone postcode appears only in the postcode field');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-delivery-postcode"]').innerText`),'WC2N 5EJ');
      assert.match(result.text,/Handover schedule/);assert.match(result.text,/Sony FX3 camera ×2/);assert.match(result.text,/6 Jan 2027 · 17:00/);
      assert.deepEqual(await client.evaluate(`(() => {
        const leg=name=>[...document.querySelector('[data-testid="admin-handover-'+name+'-groups"] > ul').children].map(group=>[group.firstElementChild.textContent,...[...group.querySelectorAll('li')].map(item=>item.textContent)]);
        return {pickup:leg('pickup'),returned:leg('return')};
      })()`),{
        pickup:[['4 Jan 2027 · 09:00','Sony FX3 camera ×2'],['4 Jan 2027 · 10:00','Very long cinema lens listing that must wrap inside the panel']],
        returned:[['5 Jan 2027 · 18:00','Sony FX3 camera ×2'],['6 Jan 2027 · 17:00','Very long cinema lens listing that must wrap inside the panel']],
      });
      assert.doesNotMatch(result.text,/See times by item/,'Per-item schedules render once, under their own heading');
      assert.match(result.text,/Meet outside Waterstones at the confirmed time/,'one-way return instructions remain visible');
      const copyButton = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Copy address')`;
      assert(await client.evaluate(`(${copyButton})?.getBoundingClientRect().height>=44`),'Copy is touch sized');
      await client.evaluate(`(${copyButton}).click()`);
      for(let attempt=0;attempt<30&&!await client.evaluate(`document.body.innerText.includes('Address copied')`);attempt++)await wait(30);
      assert.equal(await client.evaluate('window.__copiedAddress'),booking.address,'The copy contains the complete address and postcode');
      await client.evaluate(`window.__denyClipboard=true;(${copyButton}).click()`);
      for(let attempt=0;attempt<30&&!await client.evaluate(`document.body.innerText.includes('Select the address to copy it.')`);attempt++)await wait(30);
      assert(await client.evaluate(`document.body.innerText.includes('Select the address to copy it.')`),'A clipboard denial offers a manual fallback');
      const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-admin-handover-summary-${device.name}.png`,Buffer.from(screenshot.data,'base64'));
    }
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?inline`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search === '?inline' && document.querySelector('[data-testid="admin-delivery-address"]')?.innerText.includes('123 North Street London')`);attempt++)await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-delivery-address"]').innerText`),/123 North Street London WC2N 5EJ/,'An inline postcode is not removed along with the street address');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?ambiguous`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search === '?ambiguous' && document.body?.innerText.includes('Confirm the postcode')`);attempt++)await wait(50);
    assert(await client.evaluate(`document.body.innerText.includes('Confirm the postcode')&&!document.body.innerText.includes('Copy address')`),'An ambiguous address keeps its dispatch warning and cannot be copied as a complete address');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?postcode-only`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search === '?postcode-only' && document.body?.innerText.includes('Confirm the full street address')`);attempt++)await wait(50);
    const incomplete=await client.evaluate('document.body.innerText');
    assert.match(incomplete,/Confirm the full street address before dispatch/);
    assert.match(incomplete,/Confirm the collection address before dispatch/);
    assert.doesNotMatch(incomplete,/Copy address|Same as the delivery address above/);
    assert.equal((incomplete.match(/WC2N 5EJ/g) ?? []).length,1,'A postcode-only record shows the postcode once and flags the missing street address');
    fs.writeFileSync('/tmp/dbc-admin-delivery-incomplete-address-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?clock-change`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search === '?clock-change' && document.querySelector('[data-testid="admin-handover-pickup-time"]')?.textContent.includes('Time to confirm')`);attempt++)await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-handover-pickup-time"]').textContent`),/28 Mar 2027 · Time to confirm/);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-handover-return-time"]').textContent`),/28 Mar 2027 · 18:00/);
    assert.doesNotMatch(await client.evaluate('document.body.innerText'),/01:30/);
    for (const width of [250,390,1280]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?shared`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`location.search === '?shared' && document.querySelector('[data-testid="admin-handover-pickup-time"]')?.textContent.includes('4 Jan 2027')`);attempt++)await wait(50);
      const positions=await client.evaluate(`(() => {
        const pickup=document.querySelector('[data-testid="admin-handover-pickup-time"]').parentElement.getBoundingClientRect();
        const returned=document.querySelector('[data-testid="admin-handover-return-time"]').parentElement.getBoundingClientRect();
        return {stacked:returned.top>=pickup.bottom,overflow:document.documentElement.scrollWidth>innerWidth};
      })()`);
      assert.deepEqual(positions,{stacked:width===250,overflow:false});
      fs.writeFileSync(`/tmp/dbc-admin-delivery-shared-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    console.log('PASS synthetic real handover summary: dated one-way delivery, long address and narrow/mobile geometry.');
  } finally {if(client){client.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`)}if(browser&&browser.exitCode===null){const exited=new Promise(resolve=>browser.once('exit',resolve));browser.kill();await exited;}await new Promise(resolve=>server.close(resolve));await wait(300);await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1;});
