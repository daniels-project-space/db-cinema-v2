const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const helperSource = require("node:fs").readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helperSource.slice(0, helperSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const tmp = require("node:fs").mkdtempSync(path.join(os.tmpdir(), "dbc-rental-reminder-card-"));
  const entry = `import React from "react";import{createRoot}from"react-dom/client";import{RentalChatReminderCard}from"./src/components/rentals/RentalChatReminderCard";const root=createRoot(document.getElementById("root"));const fixtures={persistent:{kind:"return",persist:true,text:"Return: 17:00 London time. Items: 1× Sony FX3 camera."},pickup:{kind:"pickup",text:"Scheduled pickup: 10:00 London time. Items: 1× Sony FX3 camera with 16–35mm lens, 2× Sony 24–70mm cinema lens. Date: Thu, 3 Jan 2030. Please confirm your pickup plans. If plans change, message us now."},latePickup:{kind:"pickup",dueAt:1000000,sentAt:2800000,text:"Scheduled pickup: 10:00 London time. Items: 1× Sony FX3 camera."},lateDelivery:{kind:"pickup",dueAt:1000000,sentAt:2800000,text:"Scheduled delivery: 10:00 London time. Items: 1× Sony FX3 camera."},delivery:{kind:"pickup",text:"Scheduled delivery: 10:00 London time. Items: 1× Sony FX3 camera. Date: Thu 3 Jan 2030. Please confirm your delivery plans."},historical:{kind:"pickup",historical:true,text:"Scheduled pickup: 10:00 London time. Items: 1× Sony FX3 camera. Date: Thu, 3 Jan 2030. Please confirm your pickup plans."},return:{kind:"return",text:"Return: 17:00 London time. Items: 1× Sony FX3 camera with 16–35mm lens."},staffReturn:{kind:"return",staff:true,text:"Return: 17:00 London time. Items: 1× Sony FX3 camera."},historicalReturn:{kind:"return",historical:true,text:"Return: 17:00 London time. Items: 1× Sony FX3 camera."},collection:{kind:"return",text:"Courier collection: 17:00 London time. Items: 1× Sony FX3 camera. Date: Fri, 4 Jan 2030. Please confirm your collection plans."},halfway:{kind:"halfway",text:"Any issues with the gear so far? Reply here if you need help."}};window.replyCount=0;window.renderReminder=(name)=>{const f=fixtures[name];root.render(f?<main style={{width:"min(calc(100vw - 16px),900px)",margin:"8px auto"}}><RentalChatReminderCard kind={f.kind} text={f.text} historical={f.historical} dueAt={f.dueAt} sentAt={f.sentAt} checklistStorageId={f.persist?"fixture-booking:message-1":undefined} onReply={f.staff?undefined:()=>window.replyCount++}/></main>:<main><RentalChatReminderCard kind="unknown" text="not a reminder"/></main>)};window.renderReminder("pickup");`;
  const bundle = await esbuild.build({
    absWorkingDir: root,
    nodePaths: [path.join(root, "node_modules")],
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, outdir: path.join(tmp, "bundle"), platform: "browser", format: "iife", jsx: "automatic",
    loader: { ".css": "local-css" }, tsconfig: path.join(root, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const js = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(js, "The reminder card bundles for a browser render");
  const globalCss = await postcss([require("@tailwindcss/postcss")({ base: root })]).process(require("node:fs").readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const styles = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  const css = `${require("node:fs").readFileSync(path.join(root, "src/app/fonts.css"), "utf8")}\n${globalCss.css}\n${styles}\n*{box-sizing:border-box}body{margin:0;background:#101112;color:#f5f2ee;font-family:Inter,Arial,sans-serif}`;
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(js); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body><div id="root"></div><script>window.errors=[];window.addEventListener("error",event=>window.errors.push(event.message))</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = require("node:fs").mkdtempSync(path.join(os.tmpdir(), "dbc-rental-reminder-chrome-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    port = global.__dbcLaunch0.port;
    assert(port, "Headless Chrome starts for the reminder card fixture");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    for (const width of [320, 390, 768, 1280, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: width < 400 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 768 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="automated-rental-message-card"]')`); attempt++) await wait(50);
      for (const [fixture, expectedTitle, expectedContent] of [
        ["pickup", "Your pickup is coming up", "Sony FX3 camera with 16–35mm lens"],
        ["delivery", "Your delivery is coming up", "10:00 London time"],
        ["latePickup", "Your pickup is coming up", "10:00 London time"],
        ["lateDelivery", "Your delivery is coming up", "10:00 London time"],
        ["historical", "Check your pickup time", "Check your booking for the latest"],
        ["return", "Return checklist", "Sony FX3 camera with 16–35mm lens"],
        ["historicalReturn", "Check your return time", "Check your booking for the latest"],
        ["collection", "Courier collection checklist", "Have the kit ready for the courier"],
        ["staffReturn", "Return checklist", "Sony FX3 camera"],
        ["halfway", "How is everything going?", "Any issues with the gear"],
      ]) {
        await browser.evaluate(`window.renderReminder(${JSON.stringify(fixture)})`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate(`(() => {const heading=document.querySelector('[data-testid="automated-rental-message-card"] h4');return heading?.innerText===${JSON.stringify(expectedTitle)}&&heading.closest("section").innerText.includes(${JSON.stringify(expectedContent)});})()`); attempt++) await wait(50);
        const state = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="automated-rental-message-card"]'),title=card?.querySelector('h4');return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,rect:card?.getBoundingClientRect().toJSON(),kind:card?.getAttribute('data-reminder-type'),title:title?.innerText,text:card?.innerText,checklist:card?.querySelectorAll('[data-testid="rental-return-checklist-item"]').length,errors:window.errors};})()`);
        assert(state.rect && state.documentWidth <= width && state.rect.right <= width, `${width}px ${fixture} reminder fits without clipped content: ${JSON.stringify(state)}`);
        assert.equal(state.title, expectedTitle, `${width}px ${fixture} shows concise reminder heading`);
        assert(state.text.includes(expectedContent), `${width}px ${fixture} shows relevant message content`);
        if (fixture === "latePickup" || fixture === "lateDelivery") assert.doesNotMatch(state.text, /one hour|1 hour/i);
        if (fixture === "pickup") assert(state.text.includes("2× Sony 24–70mm cinema lens"), `${width}px pickup retains all scheduled items`);
        if (['pickup','delivery','collection'].includes(fixture)) {
          const schedule=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="automated-rental-message-card"]'),date=card.querySelector('[data-testid="reminder-scheduled-date"]'),copy=card.querySelector('[data-testid="reminder-message-copy"]');return {date:date?.dateTime,label:date?.textContent,time:card.querySelector('[data-testid="reminder-timing"] time')?.dateTime,items:card.querySelector('[data-testid="reminder-scheduled-items"]')?.innerText,dateBeforeCopy:date?.getBoundingClientRect().bottom<=copy.getBoundingClientRect().top,occurrences:(card.innerText.match(/London time/g)??[]).length,links:card.querySelectorAll('a').length}})()`);
          assert.equal(schedule.date,fixture==='collection'?'2030-01-04':'2030-01-03');
          assert.equal(schedule.time,fixture==='collection'?'17:00':'10:00');
          assert.match(schedule.items,/Sony FX3/);
          assert(schedule.dateBeforeCopy&&schedule.occurrences===1&&schedule.links===0,`The schedule shows its date and time once before the card copy at ${width}px: ${JSON.stringify(schedule)}`);
          assert.doesNotMatch(state.text,/Trafalgar Square|Waterstones|set up (?:your|the) gear/i,'Reminder never injects private addresses or service promises');
          if(width===390||width===1280)require('node:fs').writeFileSync(`/tmp/dbc-reminder-structured-${fixture}-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        if(fixture==='halfway') {
          const centered=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="automated-rental-message-card"]'),art=card.querySelector('[data-testid="reminder-artwork"]').getBoundingClientRect(),heading=card.querySelector('h4').getBoundingClientRect(),box=card.getBoundingClientRect();return Math.abs((art.left+art.right)/2-(box.left+box.right)/2)<2&&art.bottom<heading.top&&!card.querySelector('[data-testid="reminder-timing"]')})()`);
          assert(centered,'The halfway aperture is centered above the heading without a redundant timing row');
          assert.notEqual(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="reminder-artwork"] [data-testid="chat-aperture-orbit"]')).animationName`),'none');
          await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="reminder-artwork"] [data-testid="chat-aperture-orbit"]')).animationName`),'none');
          await browser.cmd('Emulation.setEmulatedMedia',{features:[]});
          if(width===390||width===1280)require('node:fs').writeFileSync(`/tmp/dbc-reminder-halfway-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          if (width === 1280) {
            const compact = await browser.evaluate(`(() => {
              const main = document.querySelector('main');
              main.style.maxWidth = '300px';
              const card = main.querySelector('[data-testid="automated-rental-message-card"]');
              const artwork = card.querySelector('[data-testid="reminder-artwork"]');
              const heading = card.querySelector('h4');
              const details = card.querySelector('[data-testid="reminder-message-copy"]');
              const box = card.getBoundingClientRect();
              return {
                fits: card.clientWidth >= card.scrollWidth - 1,
                artFits: artwork.getBoundingClientRect().bottom < heading.getBoundingClientRect().top,
                detailsCentered: Math.abs((details.getBoundingClientRect().left+details.getBoundingClientRect().right)/2-(box.left+box.right)/2)<2,
              };
            })()`);
            assert.deepEqual(compact, { fits: true, artFits: true, detailsCentered: true }, 'A narrow desktop chat pane retains the centered check-in');
            require('node:fs').writeFileSync('/tmp/dbc-reminder-halfway-1280-narrow.png', Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
            await browser.evaluate(`document.querySelector('main').style.maxWidth = ''`);
          }
        }
        if (fixture === "return") {
          assert.equal(state.checklist, 3, `${width}px return card gives a concise three-step return checklist`);
          assert.doesNotMatch(state.text, /~5 min|expected return time/i);
          assert.equal((state.text.match(/17:00 London time/g) ?? []).length, 1, "The legacy return reminder shows its scheduled time once");
          const checklistState = await browser.evaluate(`(() => {
            const list = document.querySelector('[data-testid="rental-return-checklist"]');
            const boxes = [...list.querySelectorAll('input[type="checkbox"]')];
            const initial = boxes.map(box => box.checked);
            list.querySelector('label').click();
            boxes[1]?.focus();
            return {initial, checked: boxes.map(box => box.checked), rowHeights: [...list.querySelectorAll('label')].map(row => row.getBoundingClientRect().height), replyCount: window.replyCount};
          })()`);
          assert.deepEqual(checklistState.initial, [false, false, false]);
          assert.deepEqual(checklistState.checked, [true, false, false]);
          assert(checklistState.rowHeights.every(height => height >= 44), "Return checklist has full-height touch targets");
          assert.equal(checklistState.replyCount, 0, "Checklist actions stay in the card");
          await browser.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
          await browser.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
          assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="rental-return-checklist"] input:checked').length`), 2);
          if (width === 390 || width === 1440) {
            const screenshot = `/tmp/dbc-actionable-return-checklist-${width}.png`;
            const captured = await browser.cmd("Page.captureScreenshot", { format: "png" });
            require("node:fs").writeFileSync(screenshot, Buffer.from(captured.data, "base64"));
          }
        }
        if (fixture === "staffReturn") {
          assert.equal(state.checklist, 3, "Staff can read the original packing instructions");
          assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="rental-return-checklist"] input').length`), 0, "Staff cannot toggle a renter's checklist");
        }
        if (fixture === "historicalReturn") {
          assert.equal(state.checklist, 0, "Historical return omits checklist actions");
          assert.doesNotMatch(state.text, /17:00 London time/i);
        }
        if (fixture === "historical") {
          assert.doesNotMatch(state.text, /10:00 London time|pickup is coming up/i);
          await browser.evaluate(`document.querySelector('[data-testid="automated-rental-message-card"] summary').click()`);
          assert.match(await browser.evaluate(`document.querySelector('[data-testid="automated-rental-message-card"]').innerText`), /10:00 London time/);
        }
        assert.deepEqual(state.errors, [], `${width}px ${fixture} has no runtime errors`);
        if (width === 320 && fixture === "pickup") {
          const screenshot = "/tmp/dbc-rental-reminder-320.png";
          const captured = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
          require("node:fs").writeFileSync(screenshot, Buffer.from(captured.data, "base64"));
          console.log(`PASS renter reminder card 320px; screenshot ${screenshot}`);
        }
      }
      await browser.evaluate(`window.renderReminder("unknown")`);
      for (let attempt = 0; attempt < 100 && await browser.evaluate(`!!document.querySelector('[data-testid="automated-rental-message-card"]')`); attempt++) await wait(50);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="automated-rental-message-card"]')`), null, `${width}px unknown reminder metadata does not create a false reminder card`);
      if (width === 390) {
        await browser.evaluate(`sessionStorage.clear(); window.renderReminder("persistent")`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="rental-return-checklist"] input')`); attempt++) await wait(50);
        await browser.evaluate(`document.querySelector('[data-testid="rental-return-checklist"] label').click()`);
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
        for (let attempt = 0; attempt < 100 && !await browser.evaluate(`typeof window.renderReminder === 'function'`); attempt++) await wait(50);
        await browser.evaluate(`window.renderReminder("persistent")`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="rental-return-checklist"] input:checked')`); attempt++) await wait(50);
        assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="rental-return-checklist"] input:checked').length`), 1, "Return checklist survives a page reload in this tab");
        await browser.evaluate(`window.renderReminder("pickup")`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate(`!!document.querySelector('[data-testid="reminder-reply-button"]')`); attempt++) await wait(50);
        await browser.evaluate(`document.querySelector('[data-testid="reminder-reply-button"]').click()`);
        assert.equal(await browser.evaluate(`window.replyCount`), 1, "renter reminder reply action is wired to the chat composer callback");
      }
      console.log(`PASS renter reminder card ${width}px`);
    }
  } finally {
    browser?.close();
    if (chrome.exitCode === null) { try { chrome.kill("SIGTERM"); } catch {} await wait(500); if (chrome.exitCode === null) { try { chrome.kill("SIGKILL"); } catch {} } }
    await new Promise(resolve => server.close(resolve));
    require("node:fs").rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    require("node:fs").rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
