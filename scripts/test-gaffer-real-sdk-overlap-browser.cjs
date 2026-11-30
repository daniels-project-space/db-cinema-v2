const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const sdk = path.join(root, 'node_modules/@elevenlabs/client/dist/platform/web/index.js');
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{GafferSessionProvider,useGafferSession}from'./src/components/gaffer/GafferSession';function Control(){const call=useGafferSession();return <><button onClick={()=>call.toggle()}>Call</button><output>{call.state}</output><output>{String(call.speaking)}</output><output>{call.voiceRecovery}</output><output>{call.error}</output></>}createRoot(document.getElementById('root')).render(<GafferSessionProvider><Control/></GafferSessionProvider>);`;
  const fixtures = {
    'convex/react': `export const useMutation=()=>async args=>{window.telemetry.push(args)};`,
    '@cvx/_generated/api': `export const api={analytics:{track:'track',recordGafferCallTelemetry:'recordGafferCallTelemetry'}};`,
    '@/lib/session': `export const getSessionId=()=> 'synthetic';`,
    'next/navigation': `export const usePathname=()=>'/gear';`,
    '@/components/gaffer/useGafferTools': `export const useGafferTools=()=>({clientTools:{lookup:async()=> 'synthetic'},dynamicVariables:{},noteCustomerMessage:value=>window.customerMessages.push(value),resetPriceRequest(){},noteAgentAlignment(){},noteAgentMessage:value=>window.agentAnswers.push(value),resetSpokenFocus(){}});`,
    '@/components/gaffer/callContext': `export const pageBrief=()=>({intent:'gear',mode:'sales',brief:'synthetic page',opening:'Hello'});export const isSignOff=()=>false;`,
    '@/components/gaffer/hintTiming': `export const createHintController=()=>({reset(){},noteTalking(){}});`,
    '@/components/gaffer/micPermission': `export const micState=async()=> 'granted';export const requestMic=async()=>({ok:true});`,
    '@elevenlabs/client': `import {Conversation as RealConversation} from ${JSON.stringify(sdk)};export const Conversation={startSession:config=>RealConversation.startSession({...config,onConversationCreated:session=>{config.onConversationCreated?.(session);window.realSession=session;const port=session.output.worklet.port;const post=port.postMessage.bind(port);port.postMessage=(message,...rest)=>{if(message.type==='buffer')window.played.push(Array.from(new Uint8Array(message.buffer)));if(message.type==='interrupt')window.interrupts++;return post(message,...rest)}}}).catch(error=>{window.startError=String(error?.stack||error);throw error})};`,
  };
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'fixtures',setup(build){build.onResolve({filter:/.*/},args=>fixtures[args.path]?{path:args.path,namespace:'fixture'}:undefined);build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:fixtures[args.path],resolveDir:root}))}}]});
  const server = http.createServer((request,response)=>{
    if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}
    if(request.url.startsWith('/voice-worklets/')){const file=path.join(root,'public',request.url.split('?')[0]);if(fs.existsSync(file)){response.setHeader('content-type','text/javascript');return fs.createReadStream(file).pipe(response)}}
    response.setHeader('content-type','text/html');response.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-real-sdk-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let client;
  try {
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    client=await connect();
    await client.cmd('Page.enable');
    await client.cmd('Network.enable');
    await client.cmd('Network.setBlockedURLs',{urls:['*elevenlabs.io*','*convex.cloud*','*convex.site*']});
    await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{window.telemetry=[];window.agentAnswers=[];window.customerMessages=[];window.played=[];window.interrupts=0;const audio=new AudioContext(),osc=audio.createOscillator(),dest=audio.createMediaStreamDestination();osc.connect(dest);osc.start();if(!navigator.mediaDevices)Object.defineProperty(navigator,'mediaDevices',{value:{}});navigator.mediaDevices.getUserMedia=async()=>dest.stream;navigator.mediaDevices.getSupportedConstraints=()=>({sampleRate:true});window.WebSocket=class extends EventTarget{constructor(url){super();if(!String(url).startsWith('wss://api.elevenlabs.io/'))throw Error('Unexpected network socket');window.socket=this;this.readyState=0;setTimeout(()=>{this.readyState=1;this.dispatchEvent(new Event('open'))},0)}send(){if(!this.started){this.started=true;setTimeout(()=>this.emit({type:'conversation_initiation_metadata',conversation_initiation_metadata_event:{conversation_id:'synthetic',agent_output_audio_format:'pcm_16000',user_input_audio_format:'pcm_16000'}}),0)}}emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}))}close(){this.readyState=3;this.dispatchEvent(new CloseEvent('close',{code:1000}))}};Object.assign(window.WebSocket,{CONNECTING:0,OPEN:1,CLOSING:2,CLOSED:3})})();`});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    const position=await client.evaluate('(()=>{const rect=document.querySelector("button").getBoundingClientRect();return{x:rect.x+rect.width/2,y:rect.y+rect.height/2}})()');
    await client.cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...position});
    await client.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...position});
    for(let attempt=0;attempt<150&&!await client.evaluate('document.querySelector("output")?.textContent==="live"');attempt++)await wait(100);
    assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'live',`The real SDK establishes its synthetic session: ${await client.evaluate('document.body.innerText')} ${await client.evaluate('window.startError')} ${JSON.stringify(await client.evaluate('({socket:!!window.socket,ready:window.socket?.readyState,session:!!window.realSession})'))}`);
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e),part=(type,id,text)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id,text}}),user=(id,text)=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:text}}),audio=(id,data)=>emit({type:'audio',audio_event:{event_id:id,audio_base_64:btoa(String.fromCharCode(...data))}});user(10,'Can I extend my rental?');part('start',11);part('start',11);audio(12,[1,2,3,4]);window.afterReplay=window.played.slice();part('start',13);audio(14,[5,6,7,8]);window.afterOverlap=window.played.slice();user(15,'Stop, check the return time instead');emit({type:'interruption',interruption_event:{event_id:16}});audio(17,[9,10,11,12]);window.afterInterrupt=window.played.slice();part('start',18);audio(19,[13,14,15,16]);window.afterReplacement=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterReplay'),[[1,2,3,4]],'A replayed start does not silence the original response');
    assert.deepEqual(await client.evaluate('window.afterOverlap'),[[1,2,3,4]],'The real SDK output drops the overlapping response audio');
    assert.deepEqual(await client.evaluate('window.afterInterrupt'),[[1,2,3,4]],'Interrupted audio does not reach the real worklet');
    assert.deepEqual(await client.evaluate('window.afterReplacement'),[[1,2,3,4],[13,14,15,16]],'A genuine caller interruption allows the next response');
    assert(await client.evaluate('window.interrupts>0'),'A genuine interruption flushes real SDK audio output');
    await client.evaluate(`(()=>{window.interruptsBeforeStale=window.interrupts;window.socket.emit({type:'interruption',interruption_event:{event_id:16}});window.socket.emit({type:'audio',audio_event:{event_id:20,audio_base_64:btoa(String.fromCharCode(17,18,19,20))}});window.afterStaleInterruption=window.played.slice()})()`);
    assert.equal(await client.evaluate('window.interrupts'),await client.evaluate('window.interruptsBeforeStale'),'A delayed interruption cannot stop the replacement response');
    assert.deepEqual(await client.evaluate('window.afterStaleInterruption'),[[1,2,3,4],[13,14,15,16],[17,18,19,20]],'The replacement response continues after a stale interruption');
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e);window.realSession.updateMode('listening');emit({type:'user_transcript',user_transcription_event:{event_id:30,user_transcript:'Can you check my dates?'}});emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:31}});emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:32}});emit({type:'agent_response',agent_response_event:{event_id:33,agent_response:'I can check your dates.'}});emit({type:'audio',audio_event:{event_id:34,audio_base_64:btoa(String.fromCharCode(21,22,23,24))}});window.afterTextBeforeAudio=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterTextBeforeAudio').then(played=>played.at(-1)),[21,22,23,24],'A response remains audible when its final text arrives before its first audio');
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e),part=(type,id)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id}}),user=id=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:'A new question'}}),answer=id=>emit({type:'agent_response',agent_response_event:{event_id:id,agent_response:'A text-only answer'}});window.realSession.updateMode('listening');user(40);part('start',41);part('stop',42);answer(43);user(50);part('start',51);emit({type:'audio',audio_event:{event_id:52,audio_base_64:btoa(String.fromCharCode(25,26,27,28))}});window.afterSilentAnswer=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterSilentAnswer').then(played=>played.at(-1)),[25,26,27,28],'A text-only response cannot prevent the next caller turn from receiving audio');
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e),part=(type,id)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id}}),user=id=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:'Another question'}});window.realSession.updateMode('listening');user(60);part('start',61);part('stop',62);emit({type:'agent_response',agent_response_event:{event_id:63,agent_response:'No audio arrived'}});emit({type:'interruption',interruption_event:{event_id:64}});user(65);part('start',66);emit({type:'audio',audio_event:{event_id:67,audio_base_64:btoa(String.fromCharCode(29,30,31,32))}});window.afterSilentInterruption=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterSilentInterruption').then(played=>played.at(-1)),[29,30,31,32],'An interruption during a silent response still permits the next caller answer');
    console.log('PASS real ElevenLabs SDK with synthetic socket and microphone: overlapping response audio blocked; caller barge-in and replacement response work.');
  } finally {if(client)client.close();chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve));server.close();try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})}catch{}}
})().catch(error=>{console.error(error);process.exitCode=1});
