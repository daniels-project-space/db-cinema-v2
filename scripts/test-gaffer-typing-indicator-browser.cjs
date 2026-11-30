const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(root, 'scripts/test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{TypingIndicator}from'./src/components/chat/ChatKit';const root=createRoot(document.getElementById('root'));window.renderTyping=mode=>root.render(mode==='none'?null:<TypingIndicator label={mode==='fixed'?'designing your kit…':undefined}/>);`;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'}});
  const css = (await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')})).css;
  const server = http.createServer((request,response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type','application/javascript');return response.end(bundle.outputFiles[0].text); }
    if (request.url === '/style.css') { response.setHeader('content-type','text/css');return response.end(css); }
    response.setHeader('content-type','text/html');response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.activeTimers=new Set();window.timerStarts=0;const oldSet=window.setInterval,oldClear=window.clearInterval;window.setInterval=(fn,delay)=>{const id=oldSet(fn,delay);if(delay===1800){window.timerStarts++;window.activeTimers.add(id)}return id};window.clearInterval=id=>{window.activeTimers.delete(id);return oldClear(id)}</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-typing-indicator-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let client;
  try {
    let port;for(let attempt=0;attempt<100&&!port;attempt++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate('typeof window.renderTyping === "function"');attempt++)await wait(50);
    await client.evaluate(`window.renderTyping('fixed')`);await wait(100);
    assert.equal(await client.evaluate('window.timerStarts'),0,'Assembler fixed label does not schedule rotation');
    assert.equal(await client.evaluate(`document.querySelector('[role="status"] .sr-only').textContent`),'designing your kit…');
    await client.evaluate(`window.renderTyping('default')`);await wait(100);
    assert.equal(await client.evaluate('window.activeTimers.size'),0,'Reduced-motion widget has no rotating timer');
    assert.equal(await client.evaluate(`document.querySelector('[role="status"] .sr-only').textContent`),'Gaffer is preparing a reply');
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('.typing-dot')).animationName`),'none','Reduced-motion dots stay still');
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await wait(100);
    assert.equal(await client.evaluate('window.activeTimers.size'),1,'Rotation resumes when motion is allowed');
    await client.evaluate(`window.renderTyping('fixed')`);await wait(100);
    assert.equal(await client.evaluate('window.activeTimers.size'),0,'Switching to a fixed assembler label stops the timer');
    await client.evaluate(`window.renderTyping('none')`);await wait(50);
    assert.equal(await client.evaluate('window.activeTimers.size'),0,'Unmount leaves no rotation timer');
    console.log('PASS shared typing indicator: widget and assembler labels, reduced motion, timer cleanup and live status text; synthetic component fixture.');
  } finally {
    if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
