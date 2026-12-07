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
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-london-day-"));
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {useLondonRentalDay,useRentalPickupClockHour} from './src/components/cart/useLondonRentalDay';function Fixture(){return <><output id="day">{useLondonRentalDay()}</output><output id="pickup-hour">{useRentalPickupClockHour()}</output></>}createRoot(document.getElementById('root')).render(<Fixture/>);`;
  await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:"tsx"},outfile:path.join(directory,"fixture.js"),bundle:true,platform:"browser",format:"iife",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"',"process.env":"{}"}});
  const server = http.createServer((request,response) => {
    if (request.url === "/fixture.js") { response.setHeader("Content-Type","text/javascript"); response.end(fs.readFileSync(path.join(directory,"fixture.js"))); }
    else response.end('<!doctype html><div id="root"></div><script>window.fixtureTime=Date.UTC(2030,6,1,22,59);Date.now=()=>window.fixtureTime+(window.fixtureRunningSince==null?0:Math.floor(performance.now()-window.fixtureRunningSince))</script><script src="/fixture.js"></script>');
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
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
    await client.cmd("Page.navigate",{url:"http://127.0.0.1:"+server.address().port});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#day")');attempt++) await wait(50);
    assert.equal(await client.evaluate('document.querySelector("#day").textContent'),"2030-07-01");
    await client.evaluate('window.fixtureTime=Date.UTC(2030,6,1,23);window.dispatchEvent(new Event("focus"))');
    for(let attempt=0;attempt<50&&await client.evaluate('document.querySelector("#day").textContent')!=="2030-07-02";attempt++) await wait(20);
    assert.equal(await client.evaluate('document.querySelector("#day").textContent'),"2030-07-02","resuming a stale basket or checkout refreshes the London rental day");
    assert.equal(await client.evaluate('document.querySelector("#pickup-hour").textContent'), String(Date.UTC(2030,6,1,23)));
    const nextElapsedHour = String(Date.UTC(2030,6,2,12));
    await client.evaluate('window.fixtureTime=Date.UTC(2030,6,2,11,59,59,500);window.fixtureRunningSince=performance.now();window.dispatchEvent(new Event("focus"))');
    for (let attempt=0;attempt<100&&await client.evaluate('document.querySelector("#pickup-hour").textContent')!==nextElapsedHour;attempt++) await wait(20);
    assert.equal(await client.evaluate('document.querySelector("#pickup-hour").textContent'), nextElapsedHour, 'An open checkout advances the availability query key when a pickup hour elapses');
    console.log("PASS London day and pickup hour refresh on a resumed browser tab and on an open tab at the next hour.");
  } finally {
    if(client) await client.close();
    if(browser) { const exited = new Promise(resolve => browser.once("exit", resolve)); browser.kill(); await exited; }
    await new Promise(resolve=>server.close(resolve));
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
