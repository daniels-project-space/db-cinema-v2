const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),esbuild=require('esbuild');
const source=fs.readFileSync('scripts/test-membership-browser.cjs','utf8'),connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const entry=`import {sendDirectChat,recoveredDraftMatches} from './src/lib/chatSendRecovery';window.sendDirectChat=sendDirectChat;window.recoveredDraftMatches=recoveredDraftMatches;window.sendTest=(scope,text,id,lose=false,isCurrent=()=>true)=>sendDirectChat(text,async digest=>{const r=await fetch('/begin',{method:'POST',body:JSON.stringify({scope,digest,id})});if(!r.ok)throw Error('blocked');return r.json()},async requestId=>{await fetch('/send',{method:'POST',body:JSON.stringify({scope,requestId})});if(lose)throw Error('response lost')},isCurrent);`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife'}),attempts=new Map(),receipts=new Set();
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}if(req.method==='POST'){let body='';req.on('data',chunk=>body+=chunk);return req.on('end',()=>{const args=JSON.parse(body);let row=attempts.get(args.scope);if(req.url==='/begin'){if(row&&row.digest!==args.digest&&row.state==='pending'){res.statusCode=409;return res.end('{}')}if(!row||row.digest!==args.digest){row={requestId:args.id,textDigest:args.digest,digest:args.digest,state:'pending'};attempts.set(args.scope,row)}return res.end(JSON.stringify(row))}if(req.url==='/send'){assert.equal(row.requestId,args.requestId);row.state='sent';receipts.add(args.scope+':'+args.requestId);return res.end('{}')}res.statusCode=404;res.end()})}res.end('<script src="/bundle.js"></script>')});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-chat-server-recovery-')),chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let first,second;
 try{let port;for(let i=0;i<100;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;const url=`http://127.0.0.1:${server.address().port}/`;first=await connect();second=await connect();for(const client of [first,second]){await client.cmd('Page.enable');await client.cmd('Page.navigate',{url});for(let i=0;i<100&&!await client.evaluate('!!window.sendTest');i++)await wait(50)}
  await first.evaluate(`Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});Storage.prototype.setItem=function(){throw Error('storage denied')}`);
  assert.equal((await first.evaluate(`sendTest('account-a/rental-a/renter','Hello','request-no-storage-001')`)).state,'sent','Direct send works without locks or browser storage');
  await first.evaluate(`sendTest('account-a/rental-b/renter','Private text','request-lost-test-001',true).catch(()=>{})`);assert.equal(receipts.size,2);
  await first.cmd('Page.reload');for(let i=0;i<100&&!await first.evaluate('!!window.sendTest');i++)await wait(50);
  assert.equal((await first.evaluate(`sendTest('account-a/rental-b/renter','Private text','request-after-reload-01')`)).state,'already_sent','Lost response and reload reuse the server attempt without a second send');assert.equal(receipts.size,2);
  const [left,right]=await Promise.all([first.evaluate(`sendTest('account-b/rental-a/owner','Same text','request-tab-one-0001')`),second.evaluate(`sendTest('account-b/rental-a/owner','Same text','request-tab-two-0002')`)]);assert.equal(left.requestId,right.requestId,'Concurrent tabs share one reserved identity');assert.equal([...receipts].filter(value=>value.startsWith('account-b/rental-a/owner:')).length,1);
  const changed=await first.evaluate(`sendTest('account-c/rental-a/renter','Draft','request-scope-change-1',false,()=>false)`);assert.equal(changed.state,'scope_changed');assert(![...receipts].some(value=>value.startsWith('account-c/')),'A scope switch before send does not dispatch');
  const switchedDuringDigest=await first.evaluate(`(async()=>{
    const digest=crypto.subtle.digest.bind(crypto.subtle);
    let release, current=true;
    crypto.subtle.digest=async (...args)=>{await new Promise(resolve=>release=resolve);return digest(...args)};
    try {
      const send=sendTest('account-d/rental-a/renter','Unsent draft','request-digest-change-1',false,()=>current);
      if(!release)throw Error('digest did not start');
      current=false;
      release();
      return await send;
    }finally{crypto.subtle.digest=digest}
  })()`);
  assert.equal(switchedDuringDigest.state,'scope_changed');
  assert(!attempts.has('account-d/rental-a/renter'),'Leaving while hashing never reserves a pending send in the previous conversation');
  const recoveryRace=await first.evaluate(`(async()=>{let current=true,finish;const pending=recoveredDraftMatches('Draft','digest',()=>current,()=>new Promise(resolve=>finish=resolve));current=false;finish('digest');return pending})()`);assert.equal(recoveryRace,null,'A scope switch during digest cannot clear the new conversation draft or set its recovery status');
  assert.equal(await first.evaluate(`recoveredDraftMatches('Draft','digest',()=>true,async()=> 'digest')`),true,'An unchanged scope still clears the matching recovered draft');
  const deadlines = await first.evaluate(`(async () => {
    const nativeTimeout = window.setTimeout;
    window.setTimeout = (callback, ms) => nativeTimeout(callback, ms === 45000 ? 20 : ms);
    try {
      const current = () => true;
      const reservation = { requestId: 'original-message-id', state: 'pending' };
      let finishReservation, finishSend, sent = 0;
      const reservationTimeout = await sendDirectChat(
        'Same draft',
        () => new Promise(resolve => { finishReservation = resolve; }),
        async () => { sent++; },
        current,
      ).catch(error => error.message);
      finishReservation(reservation);
      await Promise.resolve();
      const sentAfterLateReservation = sent;
      const sendTimeout = await sendDirectChat(
        'Same draft',
        async () => reservation,
        () => new Promise(resolve => { sent++; finishSend = resolve; }),
        current,
      ).catch(error => error.message);
      finishSend();
      const recovered = await sendDirectChat(
        'Same draft',
        async () => ({ ...reservation, state: 'sent' }),
        async () => { sent++; },
        current,
      );
      return { reservationTimeout, sentAfterLateReservation, sendTimeout, recovered, sent };
    } finally {
      window.setTimeout = nativeTimeout;
    }
  })()`);
  assert.equal(deadlines.reservationTimeout,'Message reservation timed out');
  assert.equal(deadlines.sentAfterLateReservation,0,'A late reservation does not dispatch a message');
  assert.equal(deadlines.sendTimeout,'Message acknowledgement timed out');
  assert.deepEqual(deadlines.recovered,{state:'already_sent',requestId:'original-message-id'});
  assert.equal(deadlines.sent,1,'Late acknowledgement and retry cannot dispatch a second message');
  assert([...attempts.values()].every(row=>!JSON.stringify(row).includes('Private text')),'Server reservation fixture retains only digest and ID');
  console.log('PASS direct chat browser contract: no storage/locks, lost response and reload, concurrent tabs and scope switch; simulated server only.');
 }finally{if(second)second.close();if(first)first.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(100);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
