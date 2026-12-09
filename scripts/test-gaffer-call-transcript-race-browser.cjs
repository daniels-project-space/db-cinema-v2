const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const namedActor = "Gaffer greeted the caller and Alex requested a £50 refund.";
  const teamActor = "Gaffer greeted the caller and the accounts team confirmed the refund was pending.";
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{AdminGafferCalls}from'./src/components/admin/GafferCalls';const fetchFixture=window.fetch;window.controlled=[];window.fetch=async(...args)=>{const request=JSON.parse(args[1].body);if(window.captureAll&&!request.conversationId)return new Promise(resolve=>window.controlled.push({request,resolve:value=>resolve({ok:true,json:async()=>value})}));const result=await fetchFixture(...args);if(request.conversationId)return result;return {...result,json:async()=>{const data=await result.json();data.calls.forEach(call=>call.summary=call.id==='A'?${JSON.stringify(namedActor)}:'Gaffer greeted the caller. Earlier summary.');return data;}}};function App(){const[token,setToken]=useState('one');return <><button id="token" onClick={()=>setToken(value=>value==='one'?'two':'one')}>Switch token</button><AdminGafferCalls token={token}/></>}createRoot(document.getElementById('root')).render(<App/>);`;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic'});
  const css = (await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})).css;
  const server = http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}if(request.url==='/style.css'){response.setHeader('content-type','text/css');return response.end(css)}response.setHeader('content-type','text/html');response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script>window.pending=[];window.fetch=(_url,options)=>{const args=JSON.parse(options.body);if(!args.conversationId)return Promise.resolve({ok:true,json:async()=>({calls:['A','B'].map(id=>({id,title:'Call '+id,summary:'Summary',startedAt:0,durationSecs:1,messageCount:1,channel:'web',source:'web',callSuccessful:'unknown'})),metrics:{total:2,connected:2,last24h:2,last7d:2,last30d:2,web:2,phone:0,totalSecs:2,avgSecs:1,successful:0,failed:0,truncated:false}})});return new Promise((resolve,reject)=>window.pending.push({args,resolve:value=>resolve({ok:true,json:async()=>value}),reject}));};</script><script src="/bundle.js"></script>`)});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-call-race-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  const chromeClosed=new Promise(resolve=>chrome.once('close',resolve));
  let client;
  try {
    let port; for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}} assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Runtime.enable');await client.cmd('Page.enable');await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.body && document.body.textContent.includes('Call A')`);attempt++)await wait(30);
    const callButtonText = name => client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes(${JSON.stringify('Call '+name)})).textContent`);
    const listedSummary = await callButtonText('A');
    const click = async name => {await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes(${JSON.stringify('Call '+name)})).click()`);await wait(30)};
    const resolve = async (index,id,text) => {await client.evaluate(`window.pending[${index}].resolve({id:${JSON.stringify(id)},summary:${JSON.stringify('Gaffer greeted the caller. ')}+${JSON.stringify(text)},turns:[{role:'caller',at:0,message:${JSON.stringify(text)}}],telemetry:null})`);await wait(30)};
    await click('A');await click('B');await resolve(0,'A','Private A');
    assert.equal(await client.evaluate(`document.body.textContent.includes('Private A')`),false);
    assert.equal(await client.evaluate(`document.body.textContent.includes('Fetching transcript')`),true);
    await resolve(1,'B','Private B');assert.equal(await client.evaluate(`document.body.textContent.includes('Private B')`),true);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Call B')).textContent.includes('Private B')`),true,'the selected call shows its detailed provider summary instead of an earlier list summary');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Call B')).textContent.includes('Earlier summary')`),false,'the selected call does not retain an older list summary over newer detail');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Call B')).textContent.includes('greeted')`),false,'greeting-only filler is omitted from the displayed detail summary');
    await click('B');await click('B');await resolve(2,'B',teamActor);
    const detailedSummary = await callButtonText('B');
    assert.deepEqual(
      { listPreservesActor: listedSummary.includes(namedActor), detailPreservesActor: detailedSummary.includes(teamActor) },
      { listPreservesActor: true, detailPreservesActor: true },
      'both summaries preserve explicit actors after the greeting',
    );
    assert.equal(await client.evaluate(`location.hostname==='127.0.0.1' && document.body.textContent.includes('Gaffer calls') && document.body.textContent.includes('Call B')`),true);
    for(const width of [390,1440]){await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390});await wait(80);const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-gaffer-call-fixture-${width}.png`,Buffer.from(screenshot.data,'base64'));}
    console.log('Fixture font roles:',await client.evaluate(`({body:getComputedStyle(document.body).fontFamily,heading:getComputedStyle(document.querySelector('h2')).fontFamily,fonts:document.fonts.status,route:location.href})`));
    await click('A');await click('A');await resolve(3,'A','Closed A');assert.equal(await client.evaluate(`document.body.textContent.includes('Closed A')`),false);
    await click('A');await client.evaluate(`document.querySelector('#token').click()`);await wait(30);await resolve(4,'A','Old token A');assert.equal(await client.evaluate(`document.body.textContent.includes('Old token A')`),false);
    await click('A');await resolve(5,'B','Wrong identity');assert.equal(await client.evaluate(`document.body.textContent.includes('Wrong identity')`),false);assert.equal(await client.evaluate(`document.body.textContent.includes('Transcript does not match the selected call')`),true);
    await click('B');await client.evaluate(`window.pending[6].resolve({id:'B',summary:null,turns:[],telemetry:null})`);await wait(50);
    const missingDetail=await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Call B')).textContent`);
    assert(missingDetail.includes('No substantive summary available'),'a loaded missing summary shows its honest empty state');assert(!missingDetail.includes('Earlier summary'),'a missing detailed summary cannot revive stale list claims');
    await click('B');await click('B');await client.evaluate(`window.pending[7].resolve({id:'B',summary:'Gaffer greeted the caller.',turns:[],telemetry:null})`);await wait(50);
    const greetingDetail=await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Call B')).textContent`);
    assert(greetingDetail.includes('No substantive summary available'));assert(!greetingDetail.includes('Earlier summary'),'greeting-only detail does not display stale prior claims');
    await client.evaluate(`window.captureAll=true;Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Voice settings').click()`);await wait(30);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='Refresh').click()`);await wait(30);
    await client.evaluate(`document.querySelector('#token').click()`);await wait(30);
    assert.equal(await client.evaluate(`window.controlled.length`),3,'settings, old refresh and new session list requests are controlled');
    await client.evaluate(`window.controlled[0].resolve({agents:[{agentId:'old-secret',role:'Old private setting',available:true,providerStatus:200}]});window.controlled[1].resolve({calls:[{id:'old',title:'Old private call',startedAt:0,durationSecs:1,messageCount:1,channel:'web',source:'web',callSuccessful:'unknown'}],metrics:{total:1,connected:1,last24h:1,last7d:1,last30d:1,web:1,phone:0,totalSecs:1,avgSecs:1,successful:0,failed:0,truncated:false}})`);await wait(30);
    assert.equal(await client.evaluate(`document.body.textContent.includes('Old private')`),false,'old-session list and settings never render');
    await client.evaluate(`window.controlled[2].resolve({calls:[],metrics:{total:0,connected:0,last24h:0,last7d:0,last30d:0,web:0,phone:0,totalSecs:0,avgSecs:0,successful:0,failed:0,truncated:false}})`);await wait(60);
    assert.equal(await client.evaluate(`document.body.textContent.includes('No calls yet.')`),true,'new session list remains usable');

    await client.evaluate(`window.captureAll=false;document.querySelector('#token').click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body.textContent.includes('Call B')`);attempt++)await wait(30);
    let nextDetail = await client.evaluate('window.pending.length');
    await click('B');
    await resolve(nextDetail++, 'B', 'Older finished summary');
    assert.match(await callButtonText('B'), /Older finished summary/);
    await client.evaluate('window.captureAll=true');

    async function refreshCallList(calls) {
      const index = await client.evaluate('window.controlled.length');
      await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()==='Refresh').click()`);
      for(let attempt=0;attempt<100&&!await client.evaluate(`window.controlled.length>${index}`);attempt++)await wait(30);
      const entry = {
        calls: calls.map(([id, summary]) => ({ id, title: 'Call '+id, summary, startedAt: 0, durationSecs: 1, messageCount: 1, channel: 'web', source: 'web', callSuccessful: 'unknown' })),
        metrics: { total: calls.length, connected: calls.length, last24h: calls.length, last7d: calls.length, last30d: calls.length, web: calls.length, phone: 0, totalSecs: calls.length, avgSecs: 1, successful: 0, failed: 0, truncated: false },
      };
      await client.evaluate(`window.controlled[${index}].resolve(${JSON.stringify(entry)})`);
      for(let attempt=0;attempt<100&&!await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent.trim()==='Refresh')`);attempt++)await wait(30);
    }

    await refreshCallList([['B', 'New provider list summary']]);
    assert.match(await callButtonText('B'), /New provider list summary/, 'Refresh uses the new list summary while revalidating the open transcript');
    assert.doesNotMatch(await callButtonText('B'), /Older finished summary/, 'The stale open detail must no longer override the refreshed list');
    assert.equal(await client.evaluate('window.pending.length'), nextDetail + 1, 'Refresh reloads the still selected transcript');
    await refreshCallList([['B', 'Latest provider list summary']]);
    assert.equal(await client.evaluate('window.pending.length'), nextDetail + 2, 'A second refresh issues its own current transcript request');
    await resolve(nextDetail++, 'B', 'Late reply from the previous refresh');
    assert.doesNotMatch(await callButtonText('B'), /Late reply from the previous refresh/, 'An old refresh cannot put an earlier transcript back');
    await resolve(nextDetail++, 'B', 'Newest provider transcript summary');
    assert.match(await callButtonText('B'), /Newest provider transcript summary/);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.includes('Call B')).getAttribute('aria-expanded')`), 'true');

    await refreshCallList([['A', 'Remaining call A']]);
    assert.equal(await client.evaluate('window.pending.length'), nextDetail, 'Refresh does not fetch a call missing from the new list');
    assert.equal(await client.evaluate(`document.body.textContent.includes('Newest provider transcript summary')`), false, 'A removed call cannot keep a stale transcript open');
    console.log('Gaffer call transcript selection, close, token and response identity race tests passed.');
  } finally {
    client?.close();
    if(chrome.exitCode===null && chrome.signalCode===null)chrome.kill();
    await chromeClosed;
    server.close();
    for(let attempt=0;;attempt++){
      try {await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});break}
      catch(error){if(attempt>=9 || !['ENOTEMPTY','EBUSY','EPERM'].includes(error.code))throw error;await wait(200)}
    }
  }
})().catch(error=>{console.error(error);process.exitCode=1});
