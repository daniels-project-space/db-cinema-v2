const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-time-picker-"));
  const entry = `import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {TimeSlotPicker} from './src/components/checkout/TimeSlotPicker';function Fixture(){const [value,setValue]=useState('22:00');const [slots,setSlots]=useState(['09:00','09:30','10:00']);const [limited,setLimited]=useState('09:30');return <main><h1>DB Cinema checkout</h1><TimeSlotPicker id="pickup" label="Pickup" value={value} onChange={setValue}/><TimeSlotPicker id="return" label="Return" value={limited} onChange={setLimited} allowedSlots={slots}/><button id="change-slots" onClick={()=>setSlots(['10:00'])}>Change availability</button></main>}createRoot(document.getElementById('root')).render(<Fixture/>);`;
  await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:"tsx"},outfile:path.join(directory,"fixture.js"),bundle:true,platform:"browser",format:"iife",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"',"process.env":"{}"},alias:{"@":path.join(root,"src")}});
  const server = http.createServer((request,response) => {
    if (request.url === "/fixture.js") { response.setHeader("Content-Type","text/javascript"); response.end(fs.readFileSync(path.join(directory,"fixture.js"))); }
    else if (request.url === "/fixture.css") { response.setHeader("Content-Type","text/css"); response.end(fs.readFileSync(path.join(directory,"fixture.css"))); }
    else { response.setHeader("Content-Type","text/html"); response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*,*::before,*::after{box-sizing:border-box}</style><link rel="stylesheet" href="/fixture.css"><body style="margin:0;background:#101010;color:white;font-family:Arial"><div id="root" style="padding:24px"></div><script src="/fixture.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  let client, browser;
  try {
    if (!process.env.DBC_CDP_URL) {
      const profile = path.join(directory,"chrome");
      browser = spawn("/opt/google/chrome/chrome",["--headless=new","--no-sandbox","--disable-gpu","--remote-debugging-port=0",`--user-data-dir=${profile}`,"about:blank"],{stdio:"ignore"});
      const portFile = path.join(profile,"DevToolsActivePort");
      for (let attempt=0;attempt<100&&!fs.existsSync(portFile);attempt++) await wait(100);
      if (!fs.existsSync(portFile)) throw Error("Temporary Chrome did not start");
      process.env.DBC_CDP_URL = "http://127.0.0.1:" + fs.readFileSync(portFile,"utf8").split("\n")[0];
    }
    client = await connect("about:blank");
    await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    for (const device of [{name:"mobile",width:320,height:330,mobile:true},{name:"desktop",width:1440,height:900,mobile:false}]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{...device,deviceScaleFactor:1});
      await client.cmd("Page.navigate",{url:origin});
      for (let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#pickup")');attempt++) await wait(50);
      assert.equal(await client.evaluate('document.querySelector("h1").textContent'),"DB Cinema checkout");
      await client.evaluate('document.querySelector("#pickup").focus(); document.querySelector("#pickup").click()'); await wait(100);
      const visible = () => client.evaluate(`(()=>{const button=document.querySelector('#pickup'), option=document.getElementById(button.getAttribute('aria-activedescendant')),menu=option.closest('[role=listbox]').parentElement,a=option.getBoundingClientRect(),b=menu.getBoundingClientRect();return a.top>=b.top&&a.bottom<=b.bottom})()`);
      assert.equal(await visible(),true,"Selected late time is visible on opening: "+JSON.stringify(await client.evaluate(`(()=>{const o=document.getElementById(document.querySelector('#pickup').getAttribute('aria-activedescendant')),m=o.closest('[role=listbox]').parentElement;return {option:o.getBoundingClientRect().toJSON(),menu:m.getBoundingClientRect().toJSON(),scroll:m.scrollTop,scrollHeight:m.scrollHeight}})()`)));
      if (device.mobile) assert.equal(await client.evaluate('document.querySelector("[role=listbox]").parentElement.scrollTop > 0'),true,"A short viewport actually scrolls to the selected late time");
      await client.evaluate(`document.querySelector('#pickup').dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))`); await wait(100);
      assert.equal(await visible(),true,"Keyboard Home scrolls the active time into view");
      await client.evaluate(`document.querySelector('#pickup').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))`); await wait(100);
      assert.equal(await visible(),true,"Keyboard End scrolls the active time into view");
      assert.equal(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
      const screenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-checkout-time-picker-"+device.name+".png",Buffer.from(screenshot.data,"base64"));
      await client.evaluate(`document.querySelector('#pickup').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
      assert.equal(await client.evaluate('document.querySelector("#pickup").getAttribute("aria-expanded")'),"false");
      assert.equal(await client.evaluate('document.activeElement.id'),"pickup","Selecting a time keeps focus on the trigger");
      await client.evaluate(`document.querySelector('#pickup').click();document.querySelector('#pickup').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      assert.equal(await client.evaluate('document.querySelector("#pickup").getAttribute("aria-expanded")'),"false","Escape closes the menu");
      assert.equal(await client.evaluate('document.activeElement.id'),"pickup","Escape preserves trigger focus");
      await client.evaluate(`document.querySelector('#return').focus();document.querySelector('#return').click()`);
      assert.equal(await client.evaluate(`(()=>{const button=document.querySelector('#return');const option=document.getElementById(button.getAttribute('aria-activedescendant'));return option && option.textContent==='09:30' && option.getAttribute('aria-selected')==='true' && option.getAttribute('aria-disabled')==='false'})()`),true,"A checked exact-minute return remains a selected option in the checkout menu");
      await client.evaluate(`document.querySelector('#change-slots').click()`);
      await wait(100);
      assert.equal(await client.evaluate(`(()=>{const button=document.querySelector('#return');const option=document.getElementById(button.getAttribute('aria-activedescendant'));return option && option.textContent==='10:00' && option.getAttribute('aria-disabled')==='false'})()`),true,"The active option moves to an available time when availability changes while open");
      await client.evaluate(`document.querySelector('#return').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
      assert.match(await client.evaluate(`document.querySelector('#return').textContent`),/10:00/,"Keyboard selection chooses the newly available time");
    }
    console.log("PASS checkout time picker keeps the selected and keyboard-active time visible on mobile and desktop.");
  } finally {
    if(client){client.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`)}
    if(browser&&browser.exitCode===null){const exited=new Promise(resolve=>browser.once("exit",resolve));browser.kill();await exited}
    await new Promise(resolve=>server.close(resolve));await wait(300);
    await fs.promises.rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
