const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const postcss = require('postcss');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const namedActor = "Gaffer greeted the caller and Alex requested a £50 refund.";
  const teamActor = "Gaffer greeted the caller and the accounts team confirmed the refund was pending.";
  const entry = `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{AdminGafferCalls}from'./src/components/admin/GafferCalls';const fetchFixture=window.fetch;window.controlled=[];window.fetch=async(...args)=>{const request=JSON.parse(args[1].body);if(window.captureAll&&!request.conversationId)return new Promise(resolve=>window.controlled.push({request,resolve:(value,status=200)=>resolve({ok:status===200,status,json:async()=>value})}));const result=await fetchFixture(...args);if(request.conversationId)return result;return {...result,json:async()=>{const data=await result.json();data.calls.forEach(call=>call.summary=call.id==='A'?${JSON.stringify(namedActor)}:'Gaffer greeted the caller. Earlier summary. The renter requested an FX3 for Friday. The booking includes one camera. Gaffer quoted £120. The renter will send their proof of address tomorrow. The pickup time is unconfirmed.');return data;}}};function App(){const[token,setToken]=useState('one');return <><button id="token" onClick={()=>setToken(value=>value==='one'?'two':'one')}>Switch token</button><AdminGafferCalls token={token}/></>}createRoot(document.getElementById('root')).render(<App/>);`;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic'});
  const css = (await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})).css;
  const server = http.createServer((request,response)=>{if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}if(request.url==='/style.css'){response.setHeader('content-type','text/css');return response.end(css)}response.setHeader('content-type','text/html; charset=utf-8');response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script>window.pending=[];window.fetch=(_url,options)=>{const args=JSON.parse(options.body);if(!args.conversationId)return Promise.resolve({ok:true,json:async()=>({calls:['A','B'].map(id=>({id,title:'Call '+id,summary:'Summary',startedAt:0,durationSecs:1,messageCount:1,channel:'web',source:'web',callSuccessful:'unknown'})),metrics:{total:2,connected:2,last24h:2,last7d:2,last30d:2,web:2,phone:0,totalSecs:2,avgSecs:1,successful:0,failed:0,truncated:false}})});return new Promise((resolve,reject)=>window.pending.push({args,resolve:value=>resolve({ok:true,json:async()=>value}),reject}));};</script><script src="/bundle.js"></script>`)});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-call-race-'));
  const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome' })).chrome;
  const chromeClosed=new Promise(resolve=>chrome.once('close',resolve));
  let client;
  try {
    let port; for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}} assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Runtime.enable');await client.cmd('Page.enable');await client.cmd('Emulation.setTimezoneOverride',{timezoneId:'America/Los_Angeles'});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.body && document.body.textContent.includes('Call A')`);attempt++)await wait(30);
    assert(await client.evaluate(`document.body.textContent.includes('1 Jan, 01:00')`), 'Call times use London time even when the viewer is abroad');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
    const setSearch = value => client.evaluate(`(() => {
      const input=document.querySelector('input[type="search"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await setSearch('FX3');
    for(let i=0;i<50&&!await client.evaluate(`document.body.textContent.includes('Showing 1 of 2 loaded calls')`);i++)await wait(30);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid=gaffer-call-summary-A]')`),false);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid=gaffer-call-summary-B]')`),true);
    await client.evaluate(`document.querySelector('input[type=search]').scrollIntoView({block:'start'})`);
    fs.writeFileSync('/tmp/dbc-gaffer-call-filters-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(() => {const select=document.querySelector('select');select.value='phone';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    for(let i=0;i<50&&!await client.evaluate(`document.body.textContent.includes('No loaded calls match')`);i++)await wait(30);
    assert.equal(await client.evaluate(`document.body.textContent.includes('No loaded calls match')`),true);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Clear filters').click()`);
    for(let i=0;i<50&&!await client.evaluate(`!!document.querySelector('[data-testid=gaffer-call-summary-A]')`);i++)await wait(30);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid=gaffer-call-summary-A]')`),true);
    const summarySelection = await client.evaluate(`(() => {
      const card = document.querySelector('[data-testid="gaffer-call-summary-B"]');
      const point = card?.querySelector('ul > li');
      if (!point) return null;
      const itemText = 'rental-reference-'.repeat(35);
      const originalText = point.textContent;
      point.textContent = itemText;
      const range = document.createRange();
      range.selectNodeContents(point);
      const selection = window.getSelection();
      selection.addRange(range);
      const selectedText = selection.toString();
      const fits = point.getBoundingClientRect().right <= innerWidth && point.scrollWidth <= point.clientWidth + 1;
      selection.removeAllRanges();
      point.textContent = originalText;
      return { independent: !card.closest('button'), hasSelectedText: selectedText === itemText, fits };
    })()`);
    assert.deepEqual(summarySelection,{independent:true,hasSelectedText:true,fits:true},'The call summary is a selectable list outside the transcript button and wraps long references at 320px');
    const callSummaryText = name => client.evaluate(`document.querySelector('[data-testid="gaffer-call-summary-${name}"]').textContent`);
    const listedSummary = await callSummaryText('A');
    const groupedListedSummary = await callSummaryText('B');
    for (const section of ['Renter intent', 'Key facts', 'Actions taken', 'Next steps', 'Still open']) assert(groupedListedSummary.includes(section), `Grouped summary shows its ${section} section`);
    assert(groupedListedSummary.includes('The renter will send their proof of address tomorrow.'), 'The list summary shows the agreed renter follow-up under Next steps');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    const narrowRail = await client.evaluate(`(() => {
      const card = document.querySelector('[data-testid="gaffer-call-summary-B"]');
      const previous = card.style.width;
      card.style.width = '380px';
      const [first, second] = [...card.querySelectorAll('h4')].map(heading=>heading.getBoundingClientRect());
      const transcript = document.querySelector('[data-testid="gaffer-call-transcript-B"]').getBoundingClientRect();
      const result = {stacked: second.top > first.bottom, transcriptHeight: transcript.height};
      card.style.width = previous;
      return result;
    })()`);
    assert(narrowRail.stacked && narrowRail.transcriptHeight >= 44, 'Call summary uses its own width in a desktop rail and the transcript control remains touch sized');
    for (const viewport of [{width:390,height:844,mobile:true},{width:1280,height:900,mobile:false}]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{...viewport,deviceScaleFactor:1});
      await wait(60);
      const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(`/tmp/dbc-gaffer-call-summary-${viewport.width}.png`,Buffer.from(screenshot.data,'base64'));
    }
    const click = async name => {await client.evaluate(`document.querySelector('[data-testid="gaffer-call-transcript-${name}"]').click()`);await wait(30)};
    const resolve = async (index,id,text) => {await client.evaluate(`window.pending[${index}].resolve({id:${JSON.stringify(id)},summary:${JSON.stringify('Gaffer greeted the caller. ')}+${JSON.stringify(text)},turns:[{role:'caller',at:0,message:${JSON.stringify('Caller transcript: '+text)}}],telemetry:null})`);await wait(30)};
    await click('A');await click('B');await resolve(0,'A','Private A');
    assert.equal(await client.evaluate(`document.body.textContent.includes('Private A')`),false);
    assert.equal(await client.evaluate(`document.body.textContent.includes('Fetching transcript')`),true);
    await resolve(1,'B','Private B. The verification failed. Gaffer sent a verification link. The 200 GBP payment for DBC-AAAA1234 is still pending. The 25 pounds payment for DBC-AAAA1234 cleared.');assert.equal(await client.evaluate(`document.body.textContent.includes('Private B')`),true);
    assert.equal(await client.evaluate(`document.body.textContent.includes('Caller transcript: Private B')`),true,'opening the summary keeps the full source transcript available below it');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid=gaffer-call-summary-B]').textContent.includes('Private B')`),true,'the selected call shows its detailed provider summary instead of an earlier list summary');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid=gaffer-call-summary-B]').textContent.includes('Earlier summary')`),false,'the selected call does not retain an older list summary over newer detail');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid=gaffer-call-summary-B]').textContent.includes('greeted')`),false,'greeting-only filler is omitted from the displayed detail summary');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid=gaffer-call-summary-B] h4')).find(heading=>heading.textContent==='Still open')?.parentElement.querySelector('li')?.textContent.trim()`),'The verification failed.',
      'Sending a new verification link leaves the underlying failure visible under Still open');
    assert.match(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid=gaffer-call-summary-B] h4')).find(heading=>heading.textContent==='Still open')?.parentElement.textContent`), /200 GBP payment.*still pending/,
      'A smaller cleared payment leaves the outstanding payment visible');
    await click('B');await click('B');await resolve(2,'B',teamActor);
    const detailedSummary = await callSummaryText('B');
    assert.deepEqual(
      { listPreservesActor: listedSummary.includes("Alex requested a £50 refund.") && !listedSummary.includes("Gaffer greeted"), detailPreservesActor: detailedSummary.includes("The accounts team confirmed the refund was pending.") && !detailedSummary.includes("Gaffer greeted") },
      { listPreservesActor: true, detailPreservesActor: true },
      'both summaries remove greeting filler while preserving the explicit renter or team actor',
    );
    assert.equal(await client.evaluate(`location.hostname==='127.0.0.1' && document.body.textContent.includes('Gaffer calls') && document.body.textContent.includes('Call B')`),true);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
    const longTurnFits = await client.evaluate(`(()=>{
      const turn = document.querySelector('#gaffer-transcript-B [data-testid="gaffer-transcript-utterance"]');
      if (!turn) throw Error('Expected the selected transcript turn');
      const original = turn.textContent;
      turn.textContent = 'reference'.repeat(35);
      const fits = turn.getBoundingClientRect().right <= innerWidth && turn.scrollWidth <= turn.clientWidth + 1;
      turn.textContent = original;
      return fits;
    })()`);
    assert.equal(longTurnFits,true,'An unbroken transcript reference fits at 320px');
    const transcriptStructure=await client.evaluate(`(() => {
      const panel=document.querySelector('#gaffer-transcript-B');
      const list=panel.querySelector('ol');
      const item=list.querySelector('li');
      const diagnostics=panel.querySelector('details');
      return {
        panel:panel.getAttribute('aria-label'), list:list.getAttribute('aria-label'),
        metadata:item.firstElementChild.textContent.trim(), diagnosticsClosed:!diagnostics.open,
        transcriptFirst:list.getBoundingClientRect().bottom<=diagnostics.getBoundingClientRect().top,
        transcriptHeight:item.getBoundingClientRect().height,
      };
    })()`);
    assert.equal(transcriptStructure.panel,'Transcript for Call B');
    assert.equal(transcriptStructure.list,'Spoken turns in order');
    assert.match(transcriptStructure.metadata,/Caller.*Elapsed time 0:00/);
    assert(transcriptStructure.diagnosticsClosed&&transcriptStructure.transcriptFirst&&transcriptStructure.transcriptHeight>=44);
    await client.evaluate(`document.querySelector('#gaffer-transcript-B summary').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    for(let i=0;i<20&&!await client.evaluate(`document.querySelector('#gaffer-transcript-B details').open`);i++)await wait(25);
    assert(await client.evaluate(`document.querySelector('#gaffer-transcript-B details').open`),'The diagnostics disclosure retains native keyboard operation');
    await client.evaluate(`document.querySelector('#gaffer-transcript-B summary').click()`);
    for (const width of [320,390,1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.evaluate(`document.querySelector('#gaffer-transcript-B').scrollIntoView({block:'center',behavior:'instant'})`);
      await wait(80);
      assert(await client.evaluate(`(() => {
        const row=document.querySelector('#gaffer-transcript-B li');
        const metadata=row.firstElementChild.getBoundingClientRect(),spoken=row.lastElementChild.getBoundingClientRect();
        return innerWidth<=390 ? spoken.top>=metadata.bottom : spoken.left>=metadata.right;
      })()`), `Speaker metadata leaves a clear reading column at ${width}px`);
      const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(`/tmp/dbc-gaffer-call-transcript-responsive-${width}.png`,Buffer.from(screenshot.data,'base64'));
    }
    for(const width of [390,1440]){await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===390});await wait(80);assert.equal(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'),true,`${width}px summary layout has no horizontal page overflow`);const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-gaffer-call-fixture-${width}.png`,Buffer.from(screenshot.data,'base64'));}
    console.log('Fixture font roles:',await client.evaluate(`({body:getComputedStyle(document.body).fontFamily,heading:getComputedStyle(document.querySelector('h2')).fontFamily,fonts:document.fonts.status,route:location.href})`));
    await click('A');await click('A');await resolve(3,'A','Closed A');assert.equal(await client.evaluate(`document.body.textContent.includes('Closed A')`),false);
    await click('A');await client.evaluate(`document.querySelector('#token').click()`);await wait(30);await resolve(4,'A','Old token A');assert.equal(await client.evaluate(`document.body.textContent.includes('Old token A')`),false);
    await click('A');await resolve(5,'B','Wrong identity');assert.equal(await client.evaluate(`document.body.textContent.includes('Wrong identity')`),false);assert.equal(await client.evaluate(`document.body.textContent.includes('Transcript does not match the selected call')`),true);
    await click('B');await client.evaluate(`window.pending[6].resolve({id:'B',summary:null,turns:[],telemetry:null})`);await wait(50);
    const missingDetail=await client.evaluate(`document.querySelector('[data-testid=gaffer-call-summary-B]').textContent`);
    assert(missingDetail.includes('No substantive summary available'),'a loaded missing summary shows its honest empty state');assert(!missingDetail.includes('Earlier summary'),'a missing detailed summary cannot revive stale list claims');
    await click('B');await click('B');await client.evaluate(`window.pending[7].resolve({id:'B',summary:'Gaffer greeted the caller.',turns:[],telemetry:null})`);await wait(50);
    const greetingDetail=await client.evaluate(`document.querySelector('[data-testid=gaffer-call-summary-B]').textContent`);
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
    assert.match(await callSummaryText('B'), /Older finished summary/);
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
    assert.match(await callSummaryText('B'), /New provider list summary/, 'Refresh uses the new list summary while revalidating the open transcript');
    assert.doesNotMatch(await callSummaryText('B'), /Older finished summary/, 'The stale open detail must no longer override the refreshed list');
    assert.equal(await client.evaluate('window.pending.length'), nextDetail + 1, 'Refresh reloads the still selected transcript');
    await refreshCallList([['B', 'Latest provider list summary']]);
    assert.equal(await client.evaluate('window.pending.length'), nextDetail + 2, 'A second refresh issues its own current transcript request');
    await resolve(nextDetail++, 'B', 'Late reply from the previous refresh');
    assert.doesNotMatch(await callSummaryText('B'), /Late reply from the previous refresh/, 'An old refresh cannot put an earlier transcript back');
    await resolve(nextDetail++, 'B', 'Newest provider transcript summary');
    assert.match(await callSummaryText('B'), /Newest provider transcript summary/);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid=gaffer-call-transcript-B]').getAttribute('aria-expanded')`), 'true');

    await refreshCallList([['A', 'Remaining call A']]);
    assert.equal(await client.evaluate('window.pending.length'), nextDetail, 'Refresh does not fetch a call missing from the new list');
    assert.equal(await client.evaluate(`document.body.textContent.includes('Newest provider transcript summary')`), false, 'A removed call cannot keep a stale transcript open');
    await client.evaluate(`(() => {
      const schedule=window.setTimeout;
      window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?200:ms,...args);
    })()`);
    await click('A');
    for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('Retry transcript')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.textContent'),/transcript is taking too long/);
    assert.match(await callSummaryText('A'), /Remaining call A/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry transcript').click()`);
    await resolve(nextDetail++, 'A', 'Expired transcript response');
    assert.doesNotMatch(await callSummaryText('A'), /Expired transcript response/);
    await resolve(nextDetail++, 'A', 'Recovered transcript response');
    assert.match(await callSummaryText('A'), /Recovered transcript response/);
    const stalledList = await client.evaluate('window.controlled.length');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Refresh').click()`);
    for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('Retry call list')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.textContent'), /calls are taking too long to load/);
    assert.match(await callSummaryText('A'), /Recovered transcript response/, 'A transient list outage keeps the last authorised summary');
    assert.match(await client.evaluate('document.body.textContent'), /Showing the previous results/);
    assert.equal(await client.evaluate(`(document.body.textContent.match(/calls are taking too long to load/g) ?? []).length`), 1, 'The same refresh error is shown once');

    const refreshNotice = await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-gaffer-call-list-retry.png',Buffer.from(refreshNotice.data,'base64'));

    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry call list').click()`);
    const metrics = {total:1,connected:1,last24h:1,last7d:1,last30d:1,web:1,phone:0,totalSecs:1,avgSecs:1,successful:0,failed:0,truncated:false};
    const call = {id:'A',title:'Call A',summary:'Fresh call list',startedAt:0,durationSecs:1,messageCount:1,channel:'web',source:'web',callSuccessful:'unknown'};
    await client.evaluate(`window.controlled[${stalledList}].resolve(${JSON.stringify({calls:[{...call,title:'Expired call list'}],metrics})});window.controlled[${stalledList+1}].resolve(${JSON.stringify({calls:[call],metrics})})`);
    for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('Fresh call list')`);i++)await wait(30);
    assert.match(await callSummaryText('A'), /Fresh call list/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Expired call list/);
    const stalledSettings = await client.evaluate('window.controlled.length');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Voice settings').click()`);
    for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('Retry settings')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.textContent'), /Voice settings are taking too long/);
    assert.match(await callSummaryText('A'), /Fresh call list/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry settings').click()`);
    await client.evaluate(`window.controlled[${stalledSettings}].resolve({agents:[{agentId:'expired-setting',role:'Expired voice settings',available:true}]});window.controlled[${stalledSettings+1}].resolve({agents:[{agentId:'fresh-setting',role:'Web voice',available:true,interruptionsEnabled:false}]})`);
    for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('Web voice')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.textContent'), /Web voice[\s\S]*Interruptions off/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Expired voice settings/);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
    const settingsButton = `document.querySelector('button[aria-controls="gaffer-voice-settings"]')`;
    const settingsRequestCount = await client.evaluate('window.controlled.length');
    await client.evaluate(`${settingsButton}.click()`);
    await wait(50);
    assert.equal(await client.evaluate(`${settingsButton}.getAttribute('aria-expanded')`),'false');
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Web voice/);
    await client.evaluate(`${settingsButton}.click()`);
    await wait(50);
    assert.equal(await client.evaluate(`${settingsButton}.getAttribute('aria-expanded')`),'true');
    assert.equal(await client.evaluate('window.controlled.length'),settingsRequestCount,'Reopening settings reuses the loaded readback');
    assert.match(await client.evaluate('document.body.textContent'), /Web voice/);
    assert.equal(await client.evaluate('document.documentElement.scrollWidth <= innerWidth'),true);
    const settingsShot = await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-gaffer-call-settings-320.png',Buffer.from(settingsShot.data,'base64'));
    const rejectedList = await client.evaluate('window.controlled.length');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Refresh').click()`);
    assert.match(await callSummaryText('A'), /Fresh call list/, 'Previous authorised call stays visible while refreshing');
    await client.evaluate(`window.controlled[${rejectedList}].resolve({},401)`);
    for(let i=0;i<60&&!await client.evaluate(`document.body.textContent.includes('sign in again')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.textContent'), /Couldn’t confirm access to Gaffer calls/);
    assert.doesNotMatch(await client.evaluate('document.body.textContent'), /Fresh call list|Web voice|Showing the previous results/);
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
