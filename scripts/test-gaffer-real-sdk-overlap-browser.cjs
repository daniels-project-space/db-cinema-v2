const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const sdk = path.join(root, 'node_modules/@elevenlabs/client/dist/platform/web/index.js');
  const permissionCancel = process.env.DBC_GAFFER_VOICE_PERMISSION_CANCEL === '1';
  const entry = `import React,{useState}from'react';import{createRoot}from'react-dom/client';import{GafferSessionProvider,useGafferSession}from'./src/components/gaffer/GafferSession';import{MicPermission}from'./src/components/gaffer/MicPermission';function Control(){const call=useGafferSession();const[renderCount,setRenderCount]=useState(0);return <><button onClick={()=>call.toggle()}>Call</button><button id="rerender" onClick={()=>setRenderCount(value=>value+1)}>Render {renderCount}</button><output>{call.state}</output><output>{String(call.speaking)}</output><output>{call.voiceRecovery}</output><output>{call.error}</output><MicPermission/></>}createRoot(document.getElementById('root')).render(<GafferSessionProvider><Control/></GafferSessionProvider>);`;
  const fixtures = {
    'convex/react': `export const useMutation=()=>async args=>{window.telemetry.push(args)};`,
    '@cvx/_generated/api': `export const api={analytics:{track:'track',recordGafferCallTelemetry:'recordGafferCallTelemetry'}};`,
    '@/lib/session': `export const getSessionId=()=> 'synthetic';`,
    'next/navigation': `export const usePathname=()=>'/gear';`,
    '@/components/gaffer/useGafferTools': `export const useGafferTools=()=>({clientTools:{lookup:async()=>window.holdLookup?await new Promise(resolve=>window.releaseOldLookup=resolve):'synthetic'},dynamicVariables:{},noteCustomerMessage:value=>window.customerMessages.push(value),resetPriceRequest(){},noteAgentAlignment(){},noteAgentMessage:value=>window.agentAnswers.push(value),resetSpokenFocus(){}});`,
    '@/components/gaffer/callContext': `export const pageBrief=()=>({intent:'gear',mode:'sales',brief:'synthetic page',opening:'Hello'});export const isSignOff=text=>text==='Goodbye for now';`,
    '@/components/gaffer/hintTiming': `export const createHintController=()=>({reset(){},noteTalking(){}});`,
    '@/components/gaffer/micPermission': permissionCancel
      ? `export {micState,requestMic} from './src/components/gaffer/micPermission.ts';`
      : `export const micState=async()=> 'granted';export const requestMic=async()=>({ok:true});`,
    '@elevenlabs/client': `import {Conversation as RealConversation} from ${JSON.stringify(sdk)};export const Conversation={startSession:config=>{window.voiceConfigs.push(config);return RealConversation.startSession({...config,onConversationCreated:session=>{config.onConversationCreated?.(session);window.realSession=session;const port=session.output.worklet.port;const post=port.postMessage.bind(port);port.postMessage=(message,...rest)=>{if(message.type==='buffer')window.played.push(Array.from(new Uint8Array(message.buffer)));if(message.type==='interrupt')window.interrupts++;return post(message,...rest)}}}).catch(error=>{window.startError=String(error?.stack||error);throw error})}};`,
  };
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env':'{}'},plugins:[{name:'fixtures',setup(build){build.onResolve({filter:/.*/},args=>fixtures[args.path]?{path:args.path,namespace:'fixture'}:undefined);build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:fixtures[args.path],resolveDir:root}))}}]});
  const server = http.createServer((request,response)=>{
    if(request.url==='/bundle.js'){response.setHeader('content-type','text/javascript');return response.end(bundle.outputFiles[0].text)}
    if(request.url.startsWith('/voice-worklets/')){const file=path.join(root,'public',request.url.split('?')[0]);if(fs.existsSync(file)){response.setHeader('content-type','text/javascript');return fs.createReadStream(file).pipe(response)}}
    response.setHeader('content-type','text/html');response.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-real-sdk-'));
  const chromeBinary = process.env.DBC_CHROME_PATH || process.env.CHROME_BIN ||
    ['/usr/bin/google-chrome', '/opt/google/chrome/chrome'].find(candidate => fs.existsSync(candidate)) || 'chromium';
  const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: chromeBinary, extraFlags: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] })).chrome;
  let client;
  try {
    let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    client=await connect();
    await client.cmd('Page.enable');
    await client.cmd('Network.enable');
    const mobile = process.env.DBC_GAFFER_VOICE_MOBILE === '1';
    await client.cmd('Emulation.setDeviceMetricsOverride', {
      width: mobile ? 390 : 1440, height: 900, deviceScaleFactor: 1, mobile,
    });
    await client.cmd('Network.setBlockedURLs',{urls:['*elevenlabs.io*','*convex.cloud*','*convex.site*']});
    await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{window.telemetry=[];window.agentAnswers=[];window.customerMessages=[];window.played=[];window.interrupts=0;window.voiceConfigs=[];const audio=new AudioContext(),osc=audio.createOscillator(),dest=audio.createMediaStreamDestination();osc.connect(dest);osc.start();if(!navigator.mediaDevices)Object.defineProperty(navigator,'mediaDevices',{value:{}});navigator.mediaDevices.getUserMedia=async()=>dest.stream;navigator.mediaDevices.getSupportedConstraints=()=>({sampleRate:true});window.WebSocket=class extends EventTarget{constructor(url){super();if(!String(url).startsWith('wss://api.elevenlabs.io/'))throw Error('Unexpected network socket');window.socket=this;this.readyState=0;setTimeout(()=>{this.readyState=1;this.dispatchEvent(new Event('open'))},0)}send(){if(!this.started){this.started=true;setTimeout(()=>this.emit({type:'conversation_initiation_metadata',conversation_initiation_metadata_event:{conversation_id:'synthetic',agent_output_audio_format:'pcm_16000',user_input_audio_format:'pcm_16000'}}),0)}}emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}))}close(){this.readyState=3;this.dispatchEvent(new CloseEvent('close',{code:1000}))}};Object.assign(window.WebSocket,{CONNECTING:0,OPEN:1,CLOSING:2,CLOSED:3})})();`});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("button")');attempt++)await wait(50);
    if (permissionCancel) {
      await client.evaluate(`(() => {
        const status = new EventTarget();
        status.state = 'prompt';
        navigator.permissions.query = async () => status;
        const getUserMedia = navigator.mediaDevices.getUserMedia;
        window.permissionResults = [];
        navigator.mediaDevices.getUserMedia = async () => {
          if (status.state === 'granted') return getUserMedia();
          const granted = await new Promise(resolve => window.permissionResults.push(resolve));
          if (!granted) throw new DOMException('Synthetic refusal', 'NotAllowedError');
          status.state = 'granted';
          return getUserMedia();
        };
      })()`);
      const request = async count => {
        await client.evaluate(`document.querySelector('button').click()`);
        for(let attempt=0;attempt<50&&!await client.evaluate('!!document.querySelector("#mic-ask-title")');attempt++)await wait(40);
        assert.equal(await client.evaluate('document.querySelector("#mic-ask-title")?.textContent'),'Gaffer needs your mic');
        await client.evaluate(`Array.from(document.querySelectorAll('[role=dialog] button')).find(button=>button.textContent.includes('Allow microphone')).click()`);
        assert.equal(await client.evaluate('window.permissionResults.length'),count);
      };
      await request(1);
      await client.evaluate(`document.querySelector('button').click()`);
      assert.equal(await client.evaluate('window.permissionResults.length'),1,'A second call click cannot bypass the pending permission request');
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      assert.equal(await client.evaluate('!!document.querySelector("#mic-ask-title")'),false,'Escape dismisses the pending microphone prompt');
      await client.evaluate('window.permissionResults[0](false)');
      await wait(180);
      assert.equal(await client.evaluate('!!document.querySelector("#mic-ask-title")'),false,'A dismissed permission refusal cannot reopen the modal');
      await request(2);
      await client.evaluate(`document.querySelector('[role=dialog] button[aria-label=Cancel]').click()`);
      await client.evaluate('window.permissionResults[1](true)');
      await wait(1000);
      assert.equal(await client.evaluate('document.querySelector("output").textContent'),'idle','A late permission grant cannot start a call after cancel');
      assert.equal(await client.evaluate('window.voiceConfigs.length'),0,'No provider session starts after cancel');
      const callPosition = await client.evaluate(`(() => {const bounds=document.querySelector('button').getBoundingClientRect();return {x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2};})()`);
      await client.cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...callPosition});
      await client.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...callPosition});
      for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelector("output")?.textContent==="live"');attempt++)await wait(50);
      assert.equal(await client.evaluate('document.querySelector("output").textContent'),'live',`A deliberate fresh call works with the granted microphone: ${await client.evaluate('window.startError')} ${await client.evaluate('document.body.innerText')}`);
      assert.equal(await client.evaluate('window.voiceConfigs.length'),1);
      console.log('PASS cancelled browser microphone refusal and grant cannot reopen the prompt or start a call; fresh call works.');
      return;
    }
    const position=await client.evaluate('(()=>{const rect=document.querySelector("button").getBoundingClientRect();return{x:rect.x+rect.width/2,y:rect.y+rect.height/2}})()');
    await client.cmd('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,...position});
    await client.cmd('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,...position});
    for(let attempt=0;attempt<150&&!await client.evaluate('document.querySelector("output")?.textContent==="live"');attempt++)await wait(100);
    assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'live',`The real SDK establishes its synthetic session: ${await client.evaluate('document.body.innerText')} ${await client.evaluate('window.startError')} ${JSON.stringify(await client.evaluate('({socket:!!window.socket,ready:window.socket?.readyState,session:!!window.realSession})'))}`);
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e),part=(type,id,text)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id,text}}),user=(id,text)=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:text}}),audio=(id,data)=>emit({type:'audio',audio_event:{event_id:id,audio_base_64:btoa(String.fromCharCode(...data))}});user(10,'Can I extend my rental?');part('start',11);part('start',11);audio(12,[1,2,3,4]);window.afterReplay=window.played.slice();window.interruptsBeforeOverlap=window.interrupts;window.voiceConfigs[0].onConversationMetadata({conversation_id:'unrelated-provider-update'});window.voiceConfigs[0].onAgentResponseCorrection({event_id:12,original_agent_response:'I can help with that.',corrected_agent_response:'A different conclusion.'});document.querySelector('#rerender').click()})()`);
    for(let attempt=0;attempt<30&&!await client.evaluate('document.querySelector("#rerender")?.textContent.includes("Render 1")');attempt++)await wait(10);
    await client.evaluate(`(()=>{window.afterUnrelatedRender=window.played.slice();window.interruptsAfterUnrelatedRender=window.interrupts;const emit=e=>window.socket.emit(e),part=(type,id,text)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id,text}}),user=(id,text)=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:text}}),audio=(id,data)=>emit({type:'audio',audio_event:{event_id:id,audio_base_64:btoa(String.fromCharCode(...data))}});part('start',13);audio(14,[5,6,7,8]);window.afterOverlap=window.played.slice();window.interruptsAfterOverlap=window.interrupts;user(15,'Stop, check the return time instead');emit({type:'interruption',interruption_event:{event_id:16}});audio(17,[9,10,11,12]);window.afterInterrupt=window.played.slice();part('start',18);audio(19,[13,14,15,16]);window.afterReplacement=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterReplay'),[[1,2,3,4]],'A replayed start does not silence the original response');
    assert.deepEqual(await client.evaluate('window.afterUnrelatedRender'),[[1,2,3,4]],'Unrelated provider metadata/correction and a React render do not replay speech');
    assert.equal(await client.evaluate('window.interruptsAfterUnrelatedRender'),await client.evaluate('window.interruptsBeforeOverlap'),'Unrelated provider/render updates do not flush the active audio queue');
    assert.deepEqual(await client.evaluate('window.afterOverlap'),[[1,2,3,4]],'The real SDK output drops the overlapping response audio');
    assert.equal(await client.evaluate('window.interruptsAfterOverlap'),await client.evaluate('window.interruptsBeforeOverlap'),'An overlapping response cannot flush the currently queued utterance');
    assert.deepEqual(await client.evaluate('window.afterInterrupt'),[[1,2,3,4]],'Interrupted audio does not reach the real worklet');
    assert.deepEqual(await client.evaluate('window.afterReplacement'),[[1,2,3,4],[13,14,15,16]],'A genuine caller interruption allows the next response');
    assert.equal(await client.evaluate('window.interrupts'),await client.evaluate('window.interruptsAfterOverlap')+1,'A genuine caller interruption still flushes real SDK audio output');
    await client.evaluate(`(()=>{window.interruptsBeforeStale=window.interrupts;window.socket.emit({type:'interruption',interruption_event:{event_id:16}});window.socket.emit({type:'audio',audio_event:{event_id:20,audio_base_64:btoa(String.fromCharCode(17,18,19,20))}});window.afterStaleInterruption=window.played.slice()})()`);
    assert.equal(await client.evaluate('window.interrupts'),await client.evaluate('window.interruptsBeforeStale'),'A delayed interruption cannot stop the replacement response');
    assert.deepEqual(await client.evaluate('window.afterStaleInterruption'),[[1,2,3,4],[13,14,15,16],[17,18,19,20]],'The replacement response continues after a stale interruption');
    await client.evaluate(`(()=>{window.socket.emit({type:'audio',audio_event:{event_id:17,audio_base_64:btoa(String.fromCharCode(71,72,73,74))}});window.afterStaleChunk=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterStaleChunk'),await client.evaluate('window.afterStaleInterruption'),'A delayed chunk from before the replacement response never reaches the real worklet');
    await client.evaluate(`window.socket.emit({type:'audio',audio_event:{event_id:20,audio_base_64:btoa(String.fromCharCode(17,18,19,20))}});window.afterDuplicateChunk=window.played.slice()`);
    assert.deepEqual(await client.evaluate('window.afterDuplicateChunk'),[...await client.evaluate('window.afterStaleChunk'),[17,18,19,20]],'Unaligned identical PCM is preserved because repeated audio or silence cannot be distinguished from a replay');
    await client.evaluate(`(()=>{
      const emitChunk = (bytes, alignment) => window.socket.emit({
        type:'audio',audio_event:{event_id:20,audio_base_64:btoa(String.fromCharCode(...bytes)),alignment}
      });
      emitChunk([19,20,21,22]);
      emitChunk([17,18,19,20]);
      emitChunk([19,20,21,22]);
      window.afterSameEventChunks=window.played.slice();
      const firstAlignment = {chars:[' '],char_start_times_ms:[120],char_durations_ms:[40]};
      const nextAlignment = {chars:[' '],char_start_times_ms:[160],char_durations_ms:[40]};
      emitChunk([23,24,25,26], firstAlignment);
      emitChunk([23,24,25,26], nextAlignment);
      emitChunk([23,24,25,26], firstAlignment);
      window.afterSamePCM=window.played.slice();
    })()`);
    const beforeSameEvent = await client.evaluate('window.afterDuplicateChunk');
    assert.deepEqual(await client.evaluate('window.afterSameEventChunks'), [...beforeSameEvent, [19,20,21,22], [17,18,19,20], [19,20,21,22]],
      'Unaligned frames sharing an event ID are preserved even when their PCM repeats');
    assert.deepEqual(await client.evaluate('window.afterSamePCM'), [...beforeSameEvent, [19,20,21,22], [17,18,19,20], [19,20,21,22], [23,24,25,26], [23,24,25,26]],
      'Identical PCM at different aligned positions plays; a replay at the same position is suppressed');
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e);window.realSession.updateMode('listening');emit({type:'user_transcript',user_transcription_event:{event_id:30,user_transcript:'Can you check my dates?'}});emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:31}});emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:32}});emit({type:'agent_response',agent_response_event:{event_id:33,agent_response:'I can check your dates.'}});emit({type:'audio',audio_event:{event_id:34,audio_base_64:btoa(String.fromCharCode(21,22,23,24))}});window.afterTextBeforeAudio=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterTextBeforeAudio').then(played=>played.at(-1)),[21,22,23,24],'A response remains audible when its final text arrives before its first audio');
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e),part=(type,id)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id}}),user=id=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:'A new question'}}),answer=id=>emit({type:'agent_response',agent_response_event:{event_id:id,agent_response:'A text-only answer'}});window.realSession.updateMode('listening');user(40);part('start',41);part('stop',42);answer(43);user(50);part('start',51);emit({type:'audio',audio_event:{event_id:52,audio_base_64:btoa(String.fromCharCode(25,26,27,28))}});window.afterSilentAnswer=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterSilentAnswer').then(played=>played.at(-1)),[25,26,27,28],'A text-only response cannot prevent the next caller turn from receiving audio');
    await client.evaluate(`(()=>{const emit=e=>window.socket.emit(e),part=(type,id)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id}}),user=id=>emit({type:'user_transcript',user_transcription_event:{event_id:id,user_transcript:'Another question'}});window.realSession.updateMode('listening');user(60);part('start',61);part('stop',62);emit({type:'agent_response',agent_response_event:{event_id:63,agent_response:'No audio arrived'}});emit({type:'interruption',interruption_event:{event_id:64}});user(65);part('start',66);emit({type:'audio',audio_event:{event_id:67,audio_base_64:btoa(String.fromCharCode(29,30,31,32))}});window.afterSilentInterruption=window.played.slice()})()`);
    assert.deepEqual(await client.evaluate('window.afterSilentInterruption').then(played=>played.at(-1)),[29,30,31,32],'An interruption during a silent response still permits the next caller answer');
    await client.evaluate(`(()=>{
      const session=window.realSession, connection=session.connection;
      const send=connection.socket.send.bind(connection.socket);
      window.preambleToolResults=[];
      connection.socket.send=body=>{
        const message=JSON.parse(body);
        if(message.type==='client_tool_result')window.preambleToolResults.push(message.tool_call_id);
        return send(body);
      };
      session.updateMode('listening');
      window.socket.emit({type:'user_transcript',user_transcription_event:{event_id:68,user_transcript:'Has my rental been returned?'}});
      window.socket.emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:69,text:''}});
      window.socket.emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:70,text:''}});
      window.socket.emit({type:'agent_response',agent_response_event:{event_id:71,agent_response:'Let me check.'}});
      window.socket.emit({type:'client_tool_call',client_tool_call:{tool_name:'lookup',tool_call_id:'delayed-first-audio',parameters:{}}});
    })()`);
    await wait(60);
    assert.equal(await client.evaluate('window.agentAnswers.at(-1)'),'Let me check.','The SDK delivered the finished preamble text');
    assert.deepEqual(await client.evaluate('window.preambleToolResults'),[],
      'A fast completed lookup cannot close the preamble before its first audio frame');
    await client.evaluate(`window.socket.emit({type:'audio',audio_event:{event_id:72,audio_base_64:'ISIjJA=='}})`);
    assert.deepEqual(await client.evaluate('window.played.at(-1)'),[33,34,35,36],'The delayed first audio frame plays');
    assert.deepEqual(await client.evaluate('window.preambleToolResults'),[],'The lookup stays queued during the spoken preamble');
    await client.evaluate('window.realSession.updateMode("listening")');
    assert.deepEqual(await client.evaluate('window.preambleToolResults'),[],
      'A drained playback buffer can be a gap between preamble frames');
    await client.evaluate(`window.socket.emit({type:'audio',audio_event:{event_id:72,audio_base_64:'JSYnKA=='}})`);
    assert.deepEqual(await client.evaluate('window.played.at(-1)'),[37,38,39,40],
      'Streaming preamble audio after a brief drain still reaches the worklet');
    await client.evaluate('window.realSession.updateMode("listening")');
    for(let attempt=0;attempt<30&&!await client.evaluate('window.preambleToolResults.includes("delayed-first-audio")');attempt++)await wait(30);
    assert.deepEqual(await client.evaluate('window.preambleToolResults'),['delayed-first-audio'],'The lookup result is released when the preamble audio ends');
    await client.evaluate(`(()=>{
      window.socket.emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:73,text:''}});
      window.socket.emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:74,text:''}});
      window.socket.emit({type:'client_tool_call',client_tool_call:{tool_name:'lookup',tool_call_id:'no-audio-fallback',parameters:{}}});
      window.socket.emit({type:'agent_response',agent_response_event:{event_id:75,agent_response:'I am checking another detail.'}});
    })()`);
    for(let attempt=0;attempt<30&&!await client.evaluate('window.preambleToolResults.includes("no-audio-fallback")');attempt++)await wait(50);
    assert.deepEqual(await client.evaluate('window.preambleToolResults'),['delayed-first-audio','no-audio-fallback'],
      'A preamble with no audio releases the lookup once after the grace period');
    await client.evaluate(`(()=>{
      const {connection}=window.realSession;
      const send=connection.socket.send.bind(connection.socket);
      window.interruptedToolResults=[];
      connection.socket.send=body=>{
        const message=JSON.parse(body);
        if(message.type==='client_tool_result')window.interruptedToolResults.push(message);
        return send(body);
      };
      const emit=e=>window.socket.emit(e);
      emit({type:'user_transcript',user_transcription_event:{event_id:76,user_transcript:'Check that old price.'}});
      window.holdLookup=true;
      emit({type:'client_tool_call',client_tool_call:{tool_name:'lookup',tool_call_id:'interrupted-lookup',parameters:{}}});
    })()`);
    for(let attempt=0;attempt<30&&!await client.evaluate('typeof window.releaseOldLookup==="function"');attempt++)await wait(30);
    await client.evaluate(`(()=>{
      const emit=e=>window.socket.emit(e);
      emit({type:'user_transcript',user_transcription_event:{event_id:77,user_transcript:'Stop, what is my return time?'}});
      emit({type:'interruption',interruption_event:{event_id:78}});
      emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:79,text:''}});
      emit({type:'audio',audio_event:{event_id:80,audio_base_64:'LS4vMA=='}});
      window.releaseOldLookup('Old quote is £999');
      window.holdLookup=false;
    })()`);
    await wait(100);
    assert.deepEqual(await client.evaluate('window.played.at(-1)'),[45,46,47,48],'The new answer starts while the abandoned lookup is still outstanding');
    assert.deepEqual(await client.evaluate('window.interruptedToolResults'),[],'An abandoned lookup cannot start a second answer over the replacement speech');
    await client.evaluate(`(()=>{
      window.socket.emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:81,text:''}});
      window.socket.emit({type:'agent_response',agent_response_event:{event_id:82,agent_response:'Return at 18:00.'}});
      window.realSession.updateMode('listening');
    })()`);
    for(let attempt=0;attempt<40&&!await client.evaluate('window.interruptedToolResults.length===1');attempt++)await wait(50);
    const obsoleteLookup=await client.evaluate('window.interruptedToolResults[0]');
    assert.equal(obsoleteLookup?.tool_call_id,'interrupted-lookup');
    assert.match(JSON.stringify(obsoleteLookup),/outdated.*latest question/i);
    assert.doesNotMatch(JSON.stringify(obsoleteLookup),/£999/);
    assert.equal(await client.evaluate('window.agentAnswers.at(-1)'),'Return at 18:00.');
    // End during a queued spoken chunk, then immediately retry. The SDK must
    // close the old audio graph, and late callbacks from that generation must
    // not enqueue speech into either the closed call or the new one.
    await client.evaluate(`(()=>{const c=window.voiceConfigs[0],s=window.realSession;c.onMessage({source:'user',event_id:90,message:'Please check one more detail.'});c.onAgentChatResponsePart({type:'start',event_id:91});const queued=Uint8Array.of(41,42,43,44);c.onAudio(btoa(String.fromCharCode(...queued)));s.output.playAudio(queued.buffer);const pending=Uint8Array.of(45,46,47,48);c.onAudio(btoa(String.fromCharCode(...pending)));window.pendingOldAudio=pending.buffer;window.endingSession=s;window.endingConfig=c;window.playedBeforeEnd=window.played.length})()`);
    await client.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelector("output")?.textContent==="idle"');attempt++)await wait(30);
    assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'idle','Ending a live call completes before retry');
    assert.equal(await client.evaluate('window.endingSession.output.context.state'),'closed','End-call cleanup closes the prior SDK audio context');
    assert.equal(await client.evaluate('window.endingSession.output.audioElement.isConnected'),false,'End-call cleanup removes the previous hidden audio element');
    await client.evaluate(`(()=>{const old=window.endingConfig,s=window.endingSession,late=Uint8Array.of(51,52,53,54);old.onAudio(btoa(String.fromCharCode(...late)));s.output.playAudio(late.buffer)})()`);
    assert.equal(await client.evaluate('window.played.length'),await client.evaluate('window.playedBeforeEnd'),'Callbacks from an ended generation cannot enqueue another audio chunk');
    await client.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<150&&!await client.evaluate('document.querySelector("output")?.textContent==="live"');attempt++)await wait(30);
    assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'live','A fresh call retry starts after cleanup');
    await client.evaluate('window.endingSession.output.playAudio(window.pendingOldAudio)');
    assert.equal(await client.evaluate('window.played.length'),await client.evaluate('window.playedBeforeEnd'),'An SDK playback callback pending at hangup cannot post its cached audio after reconnect');
    await client.evaluate(`(()=>{const c=window.voiceConfigs[1],s=window.realSession;c.onMessage({source:'user',event_id:1,message:'Please try that again.'});c.onAgentChatResponsePart({type:'start',event_id:2});const retry=Uint8Array.of(61,62,63,64);c.onAudio(btoa(String.fromCharCode(...retry)));s.output.playAudio(retry.buffer);window.retryAudio=window.played.at(-1)})()`);
    assert.deepEqual(await client.evaluate('window.retryAudio'),[61,62,63,64],'A new call generation can speak normally after the previous call ended');
    await client.evaluate(`(()=>{
      window.realSession.updateMode('speaking');
      window.socket.emit({type:'client_tool_call',client_tool_call:{
        tool_name:'unavailable_fixture_tool',tool_call_id:'missing-tool',parameters:{},
      }});
    })()`);
    assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll("output"), node => node.textContent)'),
      ['live','true','',''],'An SDK tool error leaves the active answer speaking and the call live');
    await client.evaluate(`(()=>{
      window.droppedSession=window.realSession;
      window.droppedConfig=window.voiceConfigs[1];
      window.droppedSocket=window.socket;
      window.socket.readyState=3;
      window.socket.dispatchEvent(new CloseEvent('close',{code:1006,reason:'Synthetic lost connection'}));
    })()`);
    for(let attempt=0;attempt<120&&!await client.evaluate('window.voiceConfigs.length===3&&window.realSession!==window.droppedSession&&document.querySelector("output")?.textContent==="live"');attempt++)await wait(30);
    assert.equal(await client.evaluate('window.voiceConfigs.length'),3,'An unexpected socket drop starts exactly one automatic reconnect');
    assert.equal(await client.evaluate('window.droppedSession.output.context.state'),'closed','Automatic reconnect closes the old provider audio context');
    assert.equal(await client.evaluate('window.droppedSession.output.audioElement.isConnected'),false,'Only the replacement socket keeps an audio element');
    await client.evaluate(`(()=>{
      const emit=e=>window.socket.emit(e);
      emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:1}});
      emit({type:'audio',audio_event:{event_id:2,audio_base_64:'QUJDRA=='}});
      window.afterAutomaticReconnect=window.played.slice();
      window.droppedConfig.onDisconnect({reason:'error'});
      window.droppedSocket.emit({type:'audio',audio_event:{event_id:3,audio_base_64:'RUZHSA=='}});
    })()`);
    assert.deepEqual(await client.evaluate('window.afterAutomaticReconnect.at(-1)'),[65,66,67,68],'The reconnect speaks with its reset event numbering');
    assert.deepEqual(await client.evaluate('window.played'),await client.evaluate('window.afterAutomaticReconnect'),'Late events from the dropped socket cannot affect the replacement');
    assert.equal(await client.evaluate('document.querySelector("output").textContent'),'live');
    await client.evaluate(`(()=>{
      const emit=e=>window.socket.emit(e);
      const part=(type,id,response)=>emit({type:'agent_chat_response_part',text_response_part:{type,event_id:id,response_id:response}});
      const audio=(id,bytes,response)=>emit({type:'audio',audio_event:{event_id:id,response_id:response,audio_base_64:btoa(String.fromCharCode(...bytes))}});
      emit({type:'user_transcript',user_transcription_event:{event_id:3,user_transcript:'Give me one answer.'}});
      part('start',4,'active-answer');
      audio(5,[69,70,71,72],'active-answer');
      const beforeOverlap=window.played.length;
      part('start',6,'discarded-answer');
      audio(7,[73,74,75,76],'discarded-answer');
      audio(8,[77,78,79,80]);
      audio(9,[81,82,83,84],'active-answer');
      window.continuingIdentifiedAudio=window.played.slice(beforeOverlap);
      emit({type:'interruption',interruption_event:{event_id:10,response_id:'active-answer'}});
      audio(11,[85,86,87,88],'active-answer');
      window.identifiedAudioAfterInterruption=window.played.slice(beforeOverlap);
    })()`);
    assert.deepEqual(await client.evaluate('window.continuingIdentifiedAudio'),[[81,82,83,84]],'The real SDK continues the identifiable original answer and drops competing or anonymous chunks');
    assert.deepEqual(await client.evaluate('window.identifiedAudioAfterInterruption'),[[81,82,83,84]],'A genuine interruption still stops the identifiable answer');
    await client.evaluate(`(()=>{
      const emit=e=>window.socket.emit(e);
      emit({type:'user_transcript',user_transcription_event:{event_id:12,user_transcript:'Goodbye for now'}});
      emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:13}});
      emit({type:'audio',audio_event:{event_id:14,audio_base_64:'WVpbXA=='}});
      window.realSession.updateMode('listening');
    })()`);
    await wait(550);
    assert.equal(await client.evaluate('document.querySelector("output").textContent'),'live','A pause after the first farewell frame cannot end an unfinished goodbye');
    await client.evaluate(`(()=>{
      const emit=e=>window.socket.emit(e);
      emit({type:'audio',audio_event:{event_id:15,audio_base_64:'XV5fYA=='}});
      emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:16}});
      emit({type:'agent_response',agent_response_event:{event_id:17,agent_response:'Thanks. See you on set.'}});
      window.realSession.updateMode('listening');
    })()`);
    assert.deepEqual(await client.evaluate('window.played.slice(-2)'),[[89,90,91,92],[93,94,95,96]],'Both frames of the slow farewell reach the worklet');
    for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelector("output")?.textContent==="idle"');attempt++)await wait(30);
    assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'idle','The finished spoken farewell still ends the call');
    for (const [providerEvent, expectedMessage] of [
      [{type:'agent_tool_response',agent_tool_response:{tool_name:'end_call'}}, ''],
      [{type:'error',error_event:{error_type:'max_duration_exceeded', message:'Maximum conversation duration exceeded'}},
        'This call reached its time limit. Call again or continue in chat.'],
    ]) {
      await client.evaluate('document.querySelector("button").click()');
      for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelector("output")?.textContent==="live"');attempt++)await wait(30);
      assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'live');
      const attemptsBeforeEnd = await client.evaluate('window.voiceConfigs.length');
      await client.evaluate(`window.terminalSession=window.realSession;window.socket.emit(${JSON.stringify(providerEvent)})`);
      for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelector("output")?.textContent==="idle" || window.realSession!==window.terminalSession');attempt++)await wait(30);
      assert.equal(await client.evaluate('window.voiceConfigs.length'), attemptsBeforeEnd, 'A provider-requested call ending does not start a fresh call');
      assert.equal(await client.evaluate('window.terminalSession.output.context.state'), 'closed');
      assert.deepEqual(await client.evaluate('Array.from(document.querySelectorAll("output"), node => node.textContent)'),
        ['idle','false','',expectedMessage]);
    }
    await client.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelector("output")?.textContent==="live"');attempt++)await wait(30);
    assert.equal(await client.evaluate('document.querySelector("output")?.textContent'),'live');
    await client.evaluate(`(()=>{
      const emit=e=>window.socket.emit(e);
      emit({type:'user_transcript',user_transcription_event:{event_id:20,user_transcript:'Can you check this?'}});
      emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:21}});
      emit({type:'audio',audio_event:{event_id:22,audio_base_64:'QUJDRA=='}});
      emit({type:'agent_chat_response_part',text_response_part:{type:'start',event_id:23}});
      emit({type:'agent_chat_response_part',text_response_part:{type:'stop',event_id:24}});
    })()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('document.querySelectorAll("output")[2]?.textContent.includes("Please repeat")');attempt++)await wait(20);
    assert.match(await client.evaluate('document.querySelectorAll("output")[2].textContent'),/Please repeat your last question/,'An ambiguous response explains how to recover');
    await client.evaluate(`window.socket.emit({type:'user_transcript',user_transcription_event:{event_id:25,user_transcript:'Please check my return time.'}})`);
    for(let attempt=0;attempt<50&&await client.evaluate('!!document.querySelectorAll("output")[2]?.textContent');attempt++)await wait(20);
    assert.equal(await client.evaluate('document.querySelectorAll("output")[2].textContent'),'','A new caller turn clears the recovery prompt');
    console.log(`PASS real ElevenLabs SDK at ${mobile ? 390 : 1440}px with synthetic socket and microphone: overlapping audio, caller interruption, reconnect and a multi-part farewell verified.`);
  } finally {if(client)client.close();chrome.kill();await new Promise(resolve=>chrome.once('exit',resolve));server.close();try{fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100})}catch{}}
})().catch(error=>{console.error(error);process.exitCode=1});
