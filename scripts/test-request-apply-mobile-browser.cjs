const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {spawn}=require('node:child_process');
const esbuild=require('esbuild');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
  const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{RentalRequestApply}from'./src/components/rentals/RentalRequestApply';import styles from './src/components/rentals/RentalRequestHistory.module.css';createRoot(document.getElementById('root')).render(<section className={styles.root}><article className={styles.card}><RentalRequestApply token="admin" bookingId="booking" id="request" kind="dates"/></article><article id="invalid" className={styles.card}><RentalRequestApply token="admin" bookingId="booking" id="bad" kind="dates" requestedStart={9000000000000000} requestedEnd={9000000000000000} requestedSnapshot="saved"/></article><article id="pickup"><RentalRequestApply token="admin" bookingId="booking" id="pickup" requestId="p" kind="handover" requestedHandover={{kind:'pickup',time:'10:00',lineIndexes:[0]}} requestedSnapshot="saved"/></article><article id="return"><RentalRequestApply token="admin" bookingId="booking" id="return" requestId="r" kind="handover" requestedHandover={{kind:'return',time:'10:00',lineIndexes:[0]}} requestedSnapshot="saved"/></article><article id="cancel"><RentalRequestApply token="admin" bookingId="booking" id="cancel" kind="cancel"/></article></section>);`;
  const result=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:path.join(root,'.tmp-request-apply'),platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/cancellationPolicy|@\/lib\/renterFacingError)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',resolveDir:root,contents:args.path==='convex/react'?`export const useQuery=()=>({cancellationKind:'full_refund',controlsSnapshot:'reviewed-snapshot'});export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([name,{args}])=>[name,window.stallDetails&&!args.refreshKey?undefined:{cancellationKind:'full_refund',controlsSnapshot:'reviewed-snapshot'}]));export const useMutation=ref=>async args=>{window.calls.push({ref,args});if(window.fail)throw Error('Simulated response loss');if(window.holdUpdate)return new Promise(resolve=>window.finishUpdate=resolve);return ref==='rentalOperations.reschedule'?{ok:true,status:window.rescheduleStatus||'applied'}:{ok:true}};export const useAction=useMutation;`:args.path==='@cvx/_generated/api'?`const group=x=>new Proxy({},{get:(_,y)=>x+'.'+String(y)});export const api=new Proxy({},{get:(_,x)=>group(String(x))});`:args.path.endsWith('cancellationPolicy')?`export const cancellationTimingBasis=()=>null;export const isNoRefundWithin48HoursCancellationVersion=()=>false;`:`export const renterFacingError=(_,fallback)=>fallback;`}));
  }}]});
  const js=result.outputFiles.find(file=>file.path.endsWith('.js')).text,css=result.outputFiles.find(file=>file.path.endsWith('.css')).text;
  const server=http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(js)}response.setHeader('content-type','text/html');response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:8px;background:#111;color:white;font:14px system-ui}*{box-sizing:border-box}${css}</style><div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>`)});
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-request-apply-'));const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${directory}`],{stdio:'ignore'});let client;
  try{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100&&!port;attempt++){try{port=fs.readFileSync(path.join(directory,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:800,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('button')`);attempt++)await wait(50);assert.equal(await client.evaluate(`document.querySelector('button').textContent`),'Review requested rental dates','The initial action opens a review, not an immediate change');for(const [id,label,submit] of [['pickup','Review requested pickup time','Update pickup time'],['return','Review requested return time','Update return time'],['cancel','Review and process cancellation','Cancel rental under agreed terms']]){assert.equal(await client.evaluate(`document.querySelector('#${id} button').textContent`),label);await client.evaluate(`document.querySelector('#${id} button').click()`);await wait(20);assert.equal(await client.evaluate(`document.querySelector('#${id} form button').textContent`),submit);assert.equal(await client.evaluate('window.calls.length'),0,'Reviewing must not update the booking');}await client.evaluate(`document.querySelector('button').click()`);await wait(50);assert.equal(await client.evaluate('window.calls.length'),0,'Opening the review does not change the rental');
    assert.match(await client.evaluate(`document.querySelector('textarea').closest('label').textContent`),/reason for the update · sent to the renter in chat/i,'The form discloses that the reason is shared');
    const layout=await client.evaluate(`(()=>{const form=document.querySelector('form'),date=form.querySelector('input[type=date]'),button=form.querySelector('button'),bounds=form.getBoundingClientRect(),input=date.getBoundingClientRect();return{width:document.documentElement.scrollWidth,form:bounds.toJSON(),input:input.toJSON(),buttonHeight:button.getBoundingClientRect().height}})()`);assert(layout.width<=320&&layout.input.height>=44&&layout.input.right<=layout.form.right&&layout.buttonHeight>=44,JSON.stringify(layout));
    const longButton=await client.evaluate(`(()=>{const button=document.querySelector('form button'),original=button.textContent;button.textContent='ConfirmAnExceptionallyLongUnbrokenRequestActionLabel';const result={width:document.documentElement.scrollWidth,button:button.getBoundingClientRect().toJSON(),parent:button.parentElement.getBoundingClientRect().toJSON(),fits:button.scrollWidth<=button.clientWidth+1};button.textContent=original;return result})()`);assert(longButton.width<=320&&longButton.fits&&longButton.button.right<=longButton.parent.right,JSON.stringify(longButton));
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});assert(await client.evaluate(`(()=>{const input=document.querySelector('input[type=date]');input.focus();return input.matches(':focus-visible')&&getComputedStyle(input).outlineStyle!=='none'})()`));
    fs.writeFileSync('/tmp/dbc-approved-request-form-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    async function submitDate() {
      await client.evaluate(`(() => {
        const date = document.querySelector('input[type=date]');
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        set.call(date, '2030-01-03');
        date.dispatchEvent(new Event('input', { bubbles: true }));
        date.dispatchEvent(new Event('change', { bubbles: true }));
        document.querySelector('form').requestSubmit();
      })()`);
      await wait(50);
    }
    await submitDate();
    const call=await client.evaluate('window.calls[0]');assert.equal(call.ref,'rentalOperations.reschedule');assert.equal(call.args.start,Date.parse('2030-01-03T00:00:00Z'));assert.equal(call.args.token,'admin');assert.equal(call.args.expectedSnapshot,'reviewed-snapshot','Legacy request application carries the reviewed rental snapshot');
    assert.match(await client.evaluate(`document.querySelector('[role=status]')?.textContent || ''`),/^Rental dates updated\.$/,'The applied outcome gives a clear confirmation');
    await client.evaluate(`window.rescheduleStatus='pending';document.querySelector('button').click()`);await wait(50);
    await submitDate();
    assert.match(await client.evaluate(`document.querySelector('[role=status]')?.textContent || ''`),/Waiting for Rental Manager to confirm stock/,'A pending transfer never appears completed');
    await client.evaluate(`window.fail=true;document.querySelector('button').click()`);await wait(50);
    await submitDate();
    const alert=await client.evaluate(`document.querySelector('[role=alert]').textContent`);assert.match(alert,/could not be confirmed/i);assert.match(alert,/check the rental[’']s current status before trying again/i);assert.doesNotMatch(alert,/rental is unchanged/i,'A lost response cannot prove the mutation did not happen');
    await client.evaluate(`document.querySelector('#invalid button').click()`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('#invalid').textContent`),/collection date unavailable → return date unavailable/);
    assert.equal(await client.evaluate(`document.querySelector('#invalid form button').disabled`),true,'Malformed proposals cannot be applied');
    await client.evaluate(`window.stallDetails=true;const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>original(fn,ms===15000?100:ms,...args);document.querySelector('#invalid form button[type=button]').click()`);
    for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('#invalid form')`);i++)await wait(30);
    await client.evaluate(`document.querySelector('#invalid button').click()`);
    for(let i=0;i<80&&!await client.evaluate(`document.querySelector('#invalid').innerText.includes('Retry rental details')`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('#invalid').innerText`),/Couldn’t load the current rental details/);
    const beforeReadRetry=await client.evaluate('window.calls.length');
    await client.evaluate(`[...document.querySelectorAll('#invalid button')].find(button=>button.textContent==='Retry rental details').click()`);
    for(let i=0;i<80&&!await client.evaluate(`document.querySelector('#invalid').innerText.includes('collection date unavailable')`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('#invalid').innerText`),/collection date unavailable/);
    assert.equal(await client.evaluate('window.calls.length'),beforeReadRetry);
    await client.evaluate(`(()=>{window.fail=false;window.holdUpdate=true;window.stallDetails=false;window.calls=[];const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>original(fn,ms===45000?100:ms,...args);document.querySelector('form').requestSubmit()})()`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Check update again')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/Couldn’t confirm the update/);
    await client.evaluate(`window.finishUpdate({status:'applied'});window.holdUpdate=false`);
    for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Rental dates updated.')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/Rental dates updated/);
    assert.equal(await client.evaluate('window.calls.length'),1);
    console.log('PASS approved date form: 320px layout, keyboard focus, mutation arguments and honest uncertain outcome; synthetic fixture');
  }finally{if(client)client.close();if(chrome.exitCode===null){const exited=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await exited}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
