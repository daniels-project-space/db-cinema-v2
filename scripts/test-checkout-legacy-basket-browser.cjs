const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),{spawn}=require('node:child_process');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+'\nreturn connect;')(require);
const root=path.resolve(__dirname,'..');
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-legacy-cart-'));
const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{let client,server;try{
 const port=await new Promise((resolve,reject)=>{const listener=net.createServer();listener.once('error',reject);listener.listen(0,'127.0.0.1',()=>{const port=listener.address().port;listener.close(()=>resolve(port));});});
 const base=new URL(`http://127.0.0.1:${port}`);let output='';
 server=spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'dev','--webpack','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:{...process.env,NEXT_PUBLIC_CONVEX_URL:'http://127.0.0.1:65530',NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe']});
 server.stdout.on('data',chunk=>{output+=chunk});server.stderr.on('data',chunk=>{output+=chunk});
 let ready=false;for(let index=0;index<300;index++){if(server.exitCode!==null)throw Error(`Isolated checkout server exited: ${output.slice(-2000)}`);try{const response=await fetch(new URL('/checkout',base),{signal:AbortSignal.timeout(1000)});if(response.ok){ready=true;break}}catch{}await wait(200)}
 assert(ready,`Isolated checkout server did not become ready: ${output.slice(-2000)}`);
 for(let index=0;index<100&&!fs.existsSync(path.join(profile,'DevToolsActivePort'));index++)await wait(100);
 process.env.DBC_CDP_URL='http://127.0.0.1:'+fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];
 client=await connect();await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});const errors=[];client.on(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text);if(event.method==='Runtime.consoleAPICalled'&&event.params.type==='error')errors.push(event.params.args.map(arg=>arg.value||arg.description).join(' '));});
 await client.cmd('Runtime.enable');await client.cmd('Page.enable');await client.cmd('Network.enable');await client.cmd('Network.setBlockedURLs',{urls:['https://*','wss://*']});
 const cart=[{key:'test',listingId:'fixture',slug:'sony-fx3',title:'Synthetic FX3',start:'2030-01-01',end:'2030-01-03',pickupTime:'10:00',returnTime:'18:00',days:3,qty:1,perDay:50,total:150}];
 await client.cmd('Page.navigate',{url:new URL('/robots.txt',base).href});
 for(let index=0;index<100;index++){if(await client.evaluate(`location.origin===${JSON.stringify(base.origin)}&&location.pathname==='/robots.txt'&&document.readyState==='complete'`))break;await wait(100)}
 assert.equal(await client.evaluate(`location.origin`),base.origin,'Seed storage only after reaching the isolated site origin');
 await client.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify(cart))})`);
 assert.equal(await client.evaluate(`localStorage.getItem('dbc_cart_v1')`),JSON.stringify(cart),'The fixture basket must exist before checkout hydration');
 await client.cmd('Page.navigate',{url:new URL('/checkout',base).href});
 for(let index=0;index<150;index++){if(await client.evaluate(`document.body?.innerText.includes('Synthetic FX3')`))break;await wait(200)}
 await wait(1000);const result=await client.evaluate(`({url:location.href,title:document.title,text:document.body.innerText,storage:localStorage.getItem('dbc_cart_v1'),security:document.querySelector('[data-testid=checkout-security-quote-status]')?.innerText,pay:document.querySelector('[data-testid=checkout-pay-button]')?.disabled})`);
 assert.equal(new URL(result.url).pathname,'/checkout');assert.match(result.title,/DB Cinema/i);assert.match(result.text,/Synthetic FX3/,`Basket hydration failed; storage=${result.storage}; browser errors=${JSON.stringify(errors)}; server tail=${output.slice(-1000)}`);assert.match(result.security,/Checkout paused|Payment stays disabled/);assert.equal(result.pay,true,'An unavailable security quote must not enable payment');assert(!errors.some(error=>/Invalid equipment replacement value|Router action dispatched before initialization/.test(error)),errors.join('\n'));
 for(const width of [390,1440]){
  await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<640});
  await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').scrollIntoView({block:'end'})`);await wait(500);
  const overlap=await client.evaluate(`(()=>{const button=document.querySelector('button[aria-label="Contact us — chat with Gaffer"]'),pay=document.querySelector('[data-testid="checkout-pay-button"]');if(!button||!pay)return {missing:true};const a=button.getBoundingClientRect(),b=pay.getBoundingClientRect();const targets=[...document.querySelectorAll('main button, main a, main input, main select, main textarea, main h1, main h2, main h3, main p, main label, main summary, main span, main strong, main small')].filter(node=>{const r=node.getBoundingClientRect();return r.width>0&&r.height>0&&a.left<r.right&&a.right>r.left&&a.top<r.bottom&&a.bottom>r.top}).map(node=>node.textContent?.trim().slice(0,60));return {overlap:a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top,flow:getComputedStyle(button).position==='relative',targets}})()`);
  assert.equal(overlap.overlap,false,`Gaffer does not cover checkout payment at ${width}px`);
  assert.deepEqual(overlap.targets,[],`Gaffer does not cover important checkout content at ${width}px`);
  const shot=await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(`/tmp/dbc-checkout-gaffer-payment-${width}.png`,Buffer.from(shot.data,'base64'));
  if(overlap.flow){await client.evaluate(`document.querySelector('button[aria-label="Contact us — chat with Gaffer"]').scrollIntoView({block:'center'})`);await wait(300)}
  await client.evaluate(`document.querySelector('button[aria-label="Contact us — chat with Gaffer"]').click()`);assert.equal(await client.evaluate(`!!document.querySelector('[role="dialog"][aria-label="Chat with Gaffer"]')`),true,'Gaffer chat remains accessible');await client.evaluate(`document.querySelector('button[aria-label="Close chat"]').click()`);
 }
 await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await client.evaluate('window.scrollTo(0,0)');await wait(300);
 const visual=await client.evaluate(`(()=>{const input=document.getElementById('co-email');return {font:getComputedStyle(input).fontFamily,size:getComputedStyle(input).fontSize,width:document.documentElement.scrollWidth,viewport:innerWidth}})()`);assert.match(visual.font,/Inter/i,'The actual checkout must load its intended input font');assert.equal(visual.size,'16px','Mobile inputs use a readable size');assert.equal(visual.width,visual.viewport,'Mobile checkout must not overflow horizontally');const screenshot=await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync('/tmp/dbc-checkout-real-mobile-inputs.png',Buffer.from(screenshot.data,'base64'));
 if(process.env.DBC_OFFLINE_ONLY==='1'){
  const status=await client.evaluate(`({text:document.body.innerText,disabled:document.querySelector('[data-testid="checkout-step-continue-01"]').disabled,describedBy:document.querySelector('[data-testid="checkout-step-continue-01"]').getAttribute('aria-describedby')})`);
  assert.match(status.text,/Checking checkout settings\. Please wait before continuing\./);assert.doesNotMatch(status.text,/add: checkout settings to load/i);assert.equal(status.disabled,true);assert.match(status.describedBy,/checkout-step-pending-01/);
  console.log('PASS real checkout offline state: settings status is clear and progression remains disabled.');return;
 }
 const mobileContact=await client.evaluate(`(()=>{const name=document.getElementById('co-name').closest('[class*=detailsField]').getBoundingClientRect(),phone=document.getElementById('co-phone').closest('[class*=detailsField]').getBoundingClientRect();return {nameBottom:name.bottom,phoneTop:phone.top}})()`);assert(mobileContact.phoneTop>=mobileContact.nameBottom,'Contact fields stack without overlap on mobile');
 await client.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await wait(200);const desktop=await client.evaluate(`({path:location.pathname,heading:document.querySelector('[data-testid="checkout-step-heading-01"]')?.innerText,font:getComputedStyle(document.getElementById('co-email')).fontFamily,width:document.documentElement.scrollWidth,viewport:innerWidth})`);assert.equal(desktop.path,'/checkout');assert.match(desktop.heading,/Details/);assert.match(desktop.font,/Inter/i);assert(desktop.width<=desktop.viewport,'Desktop checkout must not overflow horizontally');const desktopShot=await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync('/tmp/dbc-checkout-real-desktop-details.png',Buffer.from(desktopShot.data,'base64'));
 const desktopContact=await client.evaluate(`['co-email','co-name','co-phone'].map(id=>{
   const input=document.getElementById(id);
   const card=input.closest('[class*=detailsField]').getBoundingClientRect();
   const label=document.querySelector('label[for="'+id+'"]').getBoundingClientRect();
   return {left:card.left,right:card.right,top:card.top,bottom:card.bottom,labelRight:label.right,inputLeft:input.getBoundingClientRect().left};
 })`);
 assert(desktopContact.every((row,index)=>row.left===desktopContact[0].left&&row.right===desktopContact[0].right&&row.inputLeft===desktopContact[0].inputLeft&&row.inputLeft>=row.labelRight&&(!index||row.top>=desktopContact[index-1].bottom)),
   `Desktop contact fields have aligned labels and inputs in distinct full-width rows: ${JSON.stringify(desktopContact)}`);
 const contactShot=await client.cmd('Page.captureScreenshot',{format:'png'});
 fs.writeFileSync('/tmp/dbc-checkout-real-desktop-details.png',Buffer.from(contactShot.data,'base64'));
 await client.evaluate(`(()=>{for(const [id,value] of [['co-email','renter@example.invalid'],['co-name','Test Renter'],['co-phone','07123456789'],['co-billing-address','123 Fixture Street, London'],['co-billing-postcode','SW1A 1AA']]){const node=document.getElementById(id),prototype=node.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
 await wait(500);
 assert.equal(await client.evaluate(`document.getElementById('co-billing-postcode').value`),'SW1A 1AA');
 for(const stage of ['02','03']) assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-progress-${stage}"]').disabled`),true,'Offline settings cannot establish the required photo policy, so checkout cannot advance');
 await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(500);
 const fallback=await client.evaluate(`(()=>{const node=document.querySelector('[data-testid="checkout-item-thumbnail"] [role="img"]');return node&&{label:node.getAttribute('aria-label'),text:getComputedStyle(node,'::after').content,hidden:getComputedStyle(node.querySelector('span')).display,width:node.getBoundingClientRect().width}})()`);
 assert.match(fallback.label,/photo unavailable/i,'Missing photos retain an accessible description even when the offline fulfilment stage is inaccessible');
 const mobileDetails=await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync('/tmp/dbc-checkout-real-mobile-offline-details.png',Buffer.from(mobileDetails.data,'base64'));
 console.log('PASS real offline checkout: legacy basket hydration and unavailable settings/quote fail closed; later stages require the separate synthetic-settings visual test.');
 }finally{if(client){client.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(()=>{})}if(chrome.exitCode===null){chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve))}if(server&&server.exitCode===null){server.kill();await new Promise(resolve=>server.once('exit',resolve))}await wait(300);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}})().catch(error=>{console.error(error);process.exitCode=1});
