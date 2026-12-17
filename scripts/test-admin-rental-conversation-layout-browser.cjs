const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const sourceCss = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.module.css"), "utf8");
const drawerCss = `@media(max-width:1600px){.inboxScreen .withTools{display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto;align-items:stretch}.inboxScreen .withTools>.header{grid-column:1;grid-row:1}.inboxScreen .withTools>.main{grid-column:1;grid-row:2;min-height:0;overflow:hidden}.inboxScreen .withTools>.composer{grid-column:1;grid-row:3}.inboxScreen .withTools>.tools{display:none;grid-column:auto;grid-row:auto}.inboxScreen .withTools>.tools[data-drawer-open="true"]{display:flex!important;position:fixed;z-index:1002;inset:71px 12px 10px auto;width:min(440px,calc(100vw - 24px));min-height:0;overflow-y:auto}.inboxScreen .toolsDrawerBackdrop[data-open="true"]{display:block;position:fixed;z-index:1001;inset:61px 0 0;background:#050606b8}.inboxScreen .headerMenuBooking{display:flex}.inboxScreen .toolsDrawerClose{display:inline-flex}.tools .toolsCard button,.tools .operationDetails button{display:inline-flex;align-items:center;min-height:40px;padding:8px 11px;border:1px solid #d5a57455;border-radius:10px;background:linear-gradient(120deg,#c5966521,#ffffff06);color:#f1ddc5;font:600 11px Arial,sans-serif}.tools .operationDetails>div{display:grid;gap:8px}}@media(max-width:600px){.inboxScreen .withTools>.tools[data-drawer-open="true"]{inset:67px 7px 6px;width:auto}}@media(max-width:430px){.inboxScreen .tools .toolsCard small{display:block;margin-top:6px;line-height:1.45}.inboxScreen .tools .toolsCard>button{display:flex;width:fit-content;max-width:100%;margin-top:8px}}`;
const css = `${sourceCss.replace(/:global\(([^()]*)\)/g, "$1")}\n@media(max-width:767px){.site-nav{display:none}.page{width:100%;min-width:0}.inboxScreen>.inbox{grid-template-columns:minmax(0,1fr)}.directory{display:none}.inboxScreen .inboxConversationPane{height:100%;width:100%}.inboxScreen .withTools{display:flex;flex-direction:column;height:100%;min-height:0}.inboxScreen .withTools>.header{flex:0 0 auto}.inboxScreen .withTools>.main{flex:1 1 0;min-height:0;overflow:hidden}.inboxScreen .withTools .messages{flex:1 1 auto;height:auto;min-height:0}.inboxScreen .withTools>.composer{flex:0 0 auto}.inboxScreen .withTools>.tools{display:none}}\n${drawerCss}`;
const gearPhoto = fs.readFileSync(path.join(root, "public/gear-loop-poster.jpg"));
const helperSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helperSource.slice(0, helperSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function assertDrawerDocumentCards(browser, width) {
  await browser.evaluate("document.querySelector('#booking-tools-open').click()");
  await delay(40);
  const rows = await browser.evaluate(`(() => [...document.querySelectorAll('[data-testid="drawer-documents"] .toolsCard')].filter(card=>card.querySelector('[data-document-kind]')).map(card=>{const title=card.querySelector('strong'),status=card.querySelector('small'),action=card.querySelector('[data-document-kind]'),box=card.getBoundingClientRect(),button=action.getBoundingClientRect(),titleBox=title.getBoundingClientRect(),statusBox=status.getBoundingClientRect(),overlap=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;return {document:title.textContent.trim(),kind:action.dataset.documentKind,label:action.textContent.trim(),accessibleName:action.getAttribute('aria-label'),insideCard:button.left>=box.left&&button.right<=box.right,actionUnderStatus:button.top>=statusBox.bottom-1,overlapsTitle:overlap(button,titleBox),overlapsStatus:overlap(button,statusBox)}}))()`);
  assert.deepEqual(rows.map(({document, kind, label, accessibleName}) => ({document, kind, label, accessibleName})), [
    { document: "Photo ID", kind: "identity", label: "Open ID copy", accessibleName: "Open Photo ID copy" },
    { document: "Proof of address", kind: "address", label: "Open address copy", accessibleName: "Open proof of address copy" },
  ], `${width}px document actions stay associated with the document on each card`);
  assert(rows.every(row => row.insideCard && !row.overlapsTitle && !row.overlapsStatus), `${width}px document actions fit without covering their status: ${JSON.stringify(rows)}`);
  if (width <= 430) assert(rows.every(row => row.actionUnderStatus), `${width}px document actions sit below their status for a clearer mobile hierarchy: ${JSON.stringify(rows)}`);
  const drawer = await browser.evaluate(`(() => {const panel=document.querySelector('.tools'),r=panel.getBoundingClientRect();return {display:getComputedStyle(panel).display,width:r.width,height:r.height,role:panel.getAttribute('role'),modal:panel.getAttribute('aria-modal'),right:r.right,viewport:innerWidth}})()`);
  assert.equal(drawer.display, "flex", `${width}px operations drawer opens`);
  assert(drawer.right <= width + 1 && drawer.width >= 280 && drawer.height > 400, `${width}px operations drawer and document cards stay in bounds: ${JSON.stringify(drawer)}`);
  fs.writeFileSync(`/tmp/dbc-admin-rental-conversation-drawer-${width}-documents.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await browser.evaluate("document.querySelector('#drawer-document-open').click()");
  assert.equal(await browser.evaluate("document.querySelector('#drawer-action-status').textContent"), "Photo ID copy opened.", `${width}px Photo ID action remains distinct`);
  await browser.evaluate("document.querySelector('#drawer-address-open').click()");
  assert.equal(await browser.evaluate("document.querySelector('#drawer-action-status').textContent"), "Proof of address copy opened.", `${width}px address action remains distinct`);
  await browser.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
}
const drawerControlsHtml = `<details class="operationDetails" data-testid="drawer-documents" open><summary>Verification documents</summary><div><div class="toolsCard"><p><strong>Photo ID</strong></p><small>Approved · secure file stored</small><button id="drawer-document-open" data-document-kind="identity" aria-label="Open Photo ID copy" type="button">Open ID copy</button></div><div class="toolsCard"><p><strong>Proof of address</strong></p><small>Approved · verified by Didit</small><button id="drawer-address-open" data-document-kind="address" aria-label="Open proof of address copy" type="button">Open address copy</button></div><div class="toolsCard"><p><strong>Verification history</strong></p><small>Current for this renter</small></div></div></details><details class="operationDetails" data-testid="drawer-manage-rental" open><summary>Manage this rental</summary><div><div class="toolsCard"><p><strong>Rental timing</strong></p><small>Pickup 2 Jan · Return 4 Jan</small><button id="drawer-change-times" type="button">Change rental times</button></div><div class="toolsCard"><p><strong>Equipment</strong></p><small>2 listings · 3 total items</small><button id="drawer-return" type="button">Mark returned</button></div></div></details><details data-testid="drawer-extension" class="operationDetails"><summary>Extension requests</summary><div><button id="drawer-extension-quote" type="button">Prepare extension quote</button></div></details><p id="drawer-action-status" role="status" class="toolsCard">Choose a booking action.</p>`;

const html = `<!doctype html><html data-management-screen="messages"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"><style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#101111;color:#eee;font:14px Arial,sans-serif}.site-header{height:61px;background:#080809;border-bottom:1px solid #ffffff12;padding:0 22px;display:flex;align-items:center;color:#e9dfd1;font-weight:600}.shell{display:flex;width:100%;height:calc(100dvh - 61px);min-height:0}.site-nav{width:236px;flex:none;background:#111;padding:20px;color:#b9b4ac;line-height:3}.page{min-width:0;min-height:0;flex:1}.inboxScreen{display:flex;flex-direction:column;height:100%;min-height:0}.inboxOverview{height:54px;flex:none;padding:7px 12px;display:flex;align-items:center;color:#d9c7b1;font-size:18px}.inbox{display:grid;grid-template-columns:clamp(220px,30%,320px) minmax(0,1fr);flex:1;min-width:0;min-height:0}.directory{min-width:0;overflow:auto;padding:12px;border-right:1px solid #ffffff12;background:#171a1a}.directoryTabs{display:flex;gap:6px;padding:8px 0 14px;color:#d9c7b1;font-size:12px}.person{padding:13px 10px;border:1px solid #ffffff14;border-radius:12px;margin:6px 0;background:#ffffff05}.person.active{border-color:#b9906e;background:linear-gradient(135deg,#423528,#242522)}.person strong,.person small{display:block}.person small{margin-top:5px;color:#a8a39b;font-size:11px;line-height:1.45}.inboxConversationPane{min-width:0;min-height:0;height:100%}.inboxSelection{display:flex;flex-direction:column;width:100%;height:100%;min-height:0}.account-controls{height:44px;flex:none;margin:0 12px 8px;border:1px solid #ffffff15;border-radius:12px;background:#ffffff05}.conversation{height:100%}.header{min-height:84px}.bookingStrip{min-height:56px}.messages{gap:16px}.message{display:flex;flex-direction:column;align-items:flex-start;max-width:92%;}.message[data-mine=true]{align-self:flex-end;align-items:flex-end}.messageMeta{margin:0 0 5px;color:#bdb4a7;font-size:11px}.messageMeta time{margin-left:8px;color:#8f908c}.management-conversation-message-copy{padding:12px 15px;border:1px solid #ffffff12;border-radius:14px 14px 14px 5px;background:#262929;color:#e4e3df;line-height:1.5}.message[data-mine=true] .management-conversation-message-copy{border-color:#6d4d39;border-radius:14px 14px 5px 14px;background:linear-gradient(135deg,#493326,#30261f)}.message[data-sender=bot] .management-conversation-message-copy{border-color:#42604b;background:#202e27}.message[data-sender=system] .management-conversation-message-copy{font-size:12px;color:#c1b6a8;background:#ffffff04}.management-conversation-date{align-self:center;color:#9e9a92;font-size:11px}.management-conversation-date span{padding:6px 12px;border:1px solid #ffffff16;border-radius:999px;background:#1c1d1c}.rentalItemsCard{width:min(100%,720px);padding:10px;border:1px solid #ffffff17;border-radius:16px;background:linear-gradient(145deg,#ffffff0c,#ffffff04 60%,#c79a6810)}.rentalItemsHeading{display:flex;justify-content:space-between;margin-bottom:8px;color:#f2eadf}.rentalItemsHeading span{color:#aaa39a;font-size:11px}.rentalItemsGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:8px}.rentalItem{display:grid;grid-template-columns:76px minmax(0,1fr);align-items:center;gap:10px;padding:7px;border:1px solid #ffffff12;border-radius:12px;background:#ffffff05}.rentalItemPhoto{width:76px;height:62px;object-fit:cover;border:1px solid #ffffff18;border-radius:9px;background:#252725}.rentalItemCopy{display:grid;gap:4px;min-width:0}.rentalItemCopy strong{color:#eee7dd;font-size:12px;line-height:1.3}.rentalItemCopy span{color:#c4b19a;font-size:10px}.composer{min-height:96px}.replyStatus{display:flex;justify-content:space-between;gap:8px;margin:0 0 8px;color:#a6c6b1;font-size:11px}.replyStatus span{color:#a8a9a3;font-size:10px}.composeForm{min-height:52px;display:flex;align-items:flex-end;gap:9px;padding:0;border:0;background:transparent}.composeForm textarea{flex:1;min-width:0;min-height:46px;padding:11px 14px;border:1px solid #555;border-radius:10px;background:#202121;color:#f8f3ed}.composeForm button{min-height:46px;border:0;border-radius:9px;padding:10px 16px;background:linear-gradient(#d5a574,#a57750);color:#22170f;font-weight:700}.emailToggle{display:flex;align-items:center;gap:8px;margin-top:8px;color:#c7beb2;font-size:11px}.emailToggle input{accent-color:#c49a73}.tools{min-width:0}.toolsCard{margin-bottom:12px;border:1px solid #ffffff15;border-radius:14px;background:#ffffff05;padding:14px}.toolsCard p{margin:0 0 9px}.toolsHeading{margin-bottom:14px}.toolsHeading h4{margin:4px 0;color:#f3e8db;font-family:Georgia,serif;font-size:20px}.toolsCard small{color:#a9a49d}.fact{display:flex;justify-content:space-between;gap:8px;margin:8px 0;color:#bdb4a7;font-size:12px}.fact strong{color:#f2eadf;text-align:right}.</style></head><body><header class="site-header">DB CINEMA <span style="margin-left:18px;color:#a49f97;font-size:12px;font-weight:400">Management　/　Messages</span></header><div class="shell"><aside class="site-nav">▦　Dashboard<br>▣　Rentals<br>♧　Customers<br>▱　Messages</aside><main class="page"><section class="inboxScreen"><div class="inboxOverview">Messaging inbox <span style="margin-left:auto;color:#97938d;font-size:12px">Workspace preview</span></div><div class="inbox"><aside class="directory"><div class="directoryTabs"><strong>Rentals · 2</strong>　Support · 1　 Email · 1</div><div class="person active"><strong>Jordan Blake　 <small style="display:inline;color:#d2aa84">3 unread</small></strong><small>Can you confirm the kit for my next shoot?</small></div><div class="person"><strong>Riley Chen</strong><small>Thanks, I’ll extend the rental through Friday.</small></div><div class="person"><strong>Casey Morgan</strong><small>Do you have the 4×5 matte box in stock?</small></div></aside><div class="inboxConversationPane"><div class="inboxSelection"><section class="conversation withTools" data-role="admin"><header class="header"><div class="identity"><span class="workspaceAvatar" style="display:grid;place-items:center;background:linear-gradient(145deg,#a87858,#3a3732);color:#fff;font-size:22px">J</span><div><h3>Jordan Blake</h3><div class="identityBadges"><span>Member</span><span>Encore III</span></div><div class="supportStatus" style="color:#a6c6b1">● Gaffer available · team can join</div></div></div><div class="headerActions"><a class="phone" href="tel:+447700900123" aria-label="Call Jordan Blake at +44 7700 900123">+44 7700 900123 <span aria-hidden="true">·</span> Call</a><button class="headerBookingControls" id="booking-tools-open" type="button" aria-label="Booking controls" title="Booking controls" aria-controls="booking-tools" aria-haspopup="dialog" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg><span class="headerBookingControlsLabel">Booking controls</span></button></div></header><div class="main"><div class="mainContent"><div class="bookingStrip"><div><h4 style="margin:0">Sony FX3 camera</h4><p>2 Jan 2030 – 4 Jan 2030 · 3 listings · Trafalgar Square pickup</p></div><span class="stage" style="padding:7px 10px;border:1px solid #54725f;border-radius:8px;color:#9fd1ad">Confirmed</span></div><div class="messages" aria-label="Rental conversation"><div class="management-conversation-date"><span>28 December 2029</span></div><div class="message" data-sender="renter"><div class="messageMeta"><strong>Jordan</strong><time>09:58</time></div><div class="management-conversation-message-copy">Can you confirm the kit for my next shoot?</div></div><div class="message" data-mine="true"><div class="messageMeta"><strong>DB Cinema team</strong><time>10:07 ✓✓</time></div><div class="management-conversation-message-copy">Yes, the set is available. Would you like me to reserve it for your upcoming shoot?</div></div><div class="message" data-sender="renter"><div class="messageMeta"><strong>Jordan</strong><time>10:24</time></div><div class="management-conversation-message-copy">Perfect. Can you confirm the camera kit and the 24–70mm lens?</div></div><div class="message" data-sender="bot"><div class="messageMeta"><strong>Gaffer</strong><time>10:24</time></div><div class="management-conversation-message-copy">I’ve checked the rental: the Sony FX3 camera and 24–70mm lens are confirmed for 2–4 January. Pickup is at Trafalgar Square.</div></div><div class="rentalItemsCard"><div class="rentalItemsHeading"><strong>Items in this rental</strong><span>2 listings</span></div><div class="rentalItemsGrid"><article class="rentalItem"><img class="rentalItemPhoto" src="/gear-loop-poster.jpg" alt="Sony FX3 camera kit in the equipment room"><div class="rentalItemCopy"><strong>Sony FX3 camera</strong><span>Qty 1 · Confirmed</span></div></article><article class="rentalItem"><img class="rentalItemPhoto" src="/gear-loop-poster.jpg" alt="Sony 24–70mm cinema lens"><div class="rentalItemCopy"><strong>Sony 24–70mm lens</strong><span>Qty 1 · Confirmed</span></div></article></div></div><div class="message" data-sender="system"><div class="management-conversation-message-copy">Payment received · verification passed · rental confirmed</div></div></div></div></div><footer class="composer"><div class="replyStatus" data-waiting="false"><strong>Renter is waiting for the team</strong><span>Last message 10:24 · London time</span></div><form class="composeForm"><button class="attachButton" type="button" aria-label="Attach file">＋</button><textarea aria-label="Message" placeholder="Reply to the renter…"></textarea><button type="button" aria-label="Send message">➤</button></form><label class="emailToggle"><input type="checkbox"><span>Send this reply by email too · opens this conversation on the website</span></label></footer><div class="toolsDrawerBackdrop" data-open="false" aria-hidden="true"></div><aside class="tools" id="booking-tools" aria-label="Rental management controls" aria-hidden="true" data-drawer-open="false"><div class="toolsHeading"><div><small>OPERATIONS</small><h4>Booking details</h4></div><button type="button" class="toolsDrawerClose" aria-label="Close booking details and controls">× <span>Close</span></button></div><div class="toolsCard"><p><strong>Rental details</strong></p><div class="fact"><span>Status</span><strong>Confirmed</strong></div><div class="fact"><span>Pickup</span><strong>2 Jan · 09:00</strong></div><div class="fact"><span>Return</span><strong>4 Jan · 18:00</strong></div><div class="fact"><span>Location</span><strong>Trafalgar Square</strong></div></div><div class="toolsCard"><p><strong>Verification</strong> <small>✓ Approved</small></p><small>Valid through 1 April 2030</small></div></aside></section></div></div></section></main></div></body></html>`;

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-rental-layout-"));
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer(); probe.once("error", reject); probe.listen(0, "127.0.0.1", () => { const value = probe.address().port; probe.close(() => resolve(value)); });
  });
  const cdpPort = await new Promise((resolve, reject) => {
    let attempts = 0;
    const probeNext = () => {
      const candidate = 42_000 + Math.floor(Math.random() * 20_000);
      const probe = net.createServer();
      probe.once("error", error => { if (++attempts >= 20) reject(error); else probeNext(); });
      probe.listen(candidate, "127.0.0.1", () => probe.close(() => resolve(candidate)));
    };
    probeNext();
  });
  const server = http.createServer((request, response) => {
    if (request.url === "/styles.css") { response.writeHead(200, { "content-type": "text/css" }); response.end(css); return; }
    if (request.url === "/gear-loop-poster.jpg") { response.writeHead(200, { "content-type": "image/jpeg" }); response.end(gearPhoto); return; }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }); response.end(html);
  });
  await new Promise(resolve => server.listen(port, "127.0.0.1", resolve));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--noerrdialogs", "--no-first-run", "--ozone-platform=headless", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`], { stdio: "ignore", detached: true });
  process.env.DBC_CDP_URL = `http://127.0.0.1:${cdpPort}`;
  let browser;
  try {
    let cdpError;
    for (let attempt = 0; attempt < 40 && !browser; attempt++) {
      try { browser = await connect(`http://127.0.0.1:${cdpPort}`); }
      catch (error) { cdpError = error; await delay(100); }
    }
    if (!browser) throw cdpError ?? new Error("Chrome DevTools did not start");
    await browser.cmd("Page.enable"); await browser.cmd("Runtime.enable");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${port}/` });
    for (let attempt = 0; attempt < 100; attempt++) { if (await browser.evaluate("document.readyState==='complete'")) break; await delay(50); }
    await browser.evaluate(`(() => {
      const panel=document.querySelector('.conversation'),tools=panel.querySelector('.tools'),backdrop=panel.querySelector('.toolsDrawerBackdrop'),menuButton=panel.querySelector('#booking-tools-open'),close=panel.querySelector('.toolsDrawerClose');
      tools.insertAdjacentHTML('beforeend', ${JSON.stringify(drawerControlsHtml)});
      const actionStatus=tools.querySelector('#drawer-action-status');tools.querySelector('#drawer-document-open').addEventListener('click',()=>actionStatus.textContent='Photo ID copy opened.');tools.querySelector('#drawer-address-open').addEventListener('click',()=>actionStatus.textContent='Proof of address copy opened.');tools.querySelector('#drawer-change-times').addEventListener('click',()=>actionStatus.textContent='Rental time controls opened.');tools.querySelector('#drawer-return').addEventListener('click',()=>actionStatus.textContent='Return controls opened.');tools.querySelector('#drawer-extension-quote').addEventListener('click',()=>actionStatus.textContent='Extension quote controls opened.');
      let previousFocus=null;
      const setOpen=open=>{tools.dataset.drawerOpen=String(open);backdrop.dataset.open=String(open);tools.setAttribute('aria-hidden',String(!open));menuButton.setAttribute('aria-expanded',String(open));if(open){tools.setAttribute('role','dialog');tools.setAttribute('aria-modal','true');previousFocus=menuButton;close.focus()}else{tools.removeAttribute('role');tools.removeAttribute('aria-modal');if(previousFocus&&innerWidth<=1600)previousFocus.focus()}};
      menuButton.addEventListener('click',()=>setOpen(true));
      close.addEventListener('click',()=>setOpen(false));
      backdrop.addEventListener('click',()=>setOpen(false));
      document.addEventListener('pointerdown',event=>{if(tools.dataset.drawerOpen==='true'&&!tools.contains(event.target)&&event.target!==menuButton)setOpen(false)});
      document.addEventListener('keydown',event=>{if(tools.dataset.drawerOpen!=='true')return;if(event.key==='Escape'){event.preventDefault();setOpen(false);return}if(event.key==='Tab'){const focusable=[...tools.querySelectorAll('button:not([disabled]),summary,[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled])')];const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}}});
    })()`);
    for (const width of [1024, 1150, 1280, 1440, 1600, 1601]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await delay(50);
      const state = await browser.evaluate(`(() => {
        const panel=document.querySelector('.conversation'),header=panel.querySelector('.header'),main=panel.querySelector('.main'),messages=panel.querySelector('.messages'),composer=panel.querySelector('.composer'),tools=panel.querySelector('.tools');
        const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};
        return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,panel:rect(panel),display:getComputedStyle(panel).display,gridColumns:getComputedStyle(panel).gridTemplateColumns,gridRows:getComputedStyle(panel).gridTemplateRows,header:rect(header),main:rect(main),mainDisplay:getComputedStyle(main).display,mainContentDisplay:getComputedStyle(panel.querySelector('.mainContent')).display,messages:rect(messages),composer:rect(composer),tools:rect(tools),toolsGridColumn:getComputedStyle(tools).gridColumn,toolsGridRow:getComputedStyle(tools).gridRow,messagesOverflow:getComputedStyle(messages).overflowY};
      })()`);
      assert.equal(state.documentWidth, width, `${width}px has no horizontal clipping: ${JSON.stringify(state)}`);
      assert.equal(state.display, "grid", `${width}px selected rental conversation uses grid: ${JSON.stringify(state)}`);
      assert(state.messages.height > 260, `${width}px messages grow into the conversation area: ${JSON.stringify(state)}`);
      assert.equal(state.messagesOverflow, "auto", `${width}px messages scroll within their panel: ${JSON.stringify(state)}`);
      const toolsDisplay = await browser.evaluate("getComputedStyle(document.querySelector('.tools')).display");
      if (width <= 1600) {
        assert.equal(toolsDisplay, "none", `${width}px tools stay collapsed until requested`);
        assert(state.messages.width >= 480, `${width}px chat receives the former rail width: ${JSON.stringify(state)}`);
      } else {
        assert(Math.abs(state.tools.y - state.header.y) < 1, `${width}px operations rail starts with the renter header: ${JSON.stringify(state)}`);
        assert(Math.abs(state.tools.bottom - state.composer.bottom) < 1, `${width}px operations rail spans through the composer: ${JSON.stringify(state)}`);
      }
      assert(Math.abs(state.main.y - state.header.bottom) < 1, `${width}px conversation begins immediately below the header: ${JSON.stringify(state)}`);
      assert(Math.abs(state.composer.bottom - state.panel.bottom) <= 1, `${width}px composer is docked to the bottom of the panel: ${JSON.stringify(state)}`);
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-admin-rental-conversation-layout-${width}.png`, Buffer.from(screenshot.data, "base64"));
      await browser.evaluate(`(() => {const messages=document.querySelector('.messages');messages.scrollTop=messages.scrollHeight})()`);
      await delay(50);
      const contentShot = await browser.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-admin-rental-conversation-content-${width}.png`, Buffer.from(contentShot.data, "base64"));
      await browser.evaluate(`(() => {document.querySelector('.messages').scrollTop=0})()`);
      if (width <= 1600) {
        await browser.evaluate("document.querySelector('#booking-tools-open').click()");
        await delay(40);
        const drawer = await browser.evaluate(`(() => {const panel=document.querySelector('.conversation'),tools=panel.querySelector('.tools'),rect=tools.getBoundingClientRect();return {display:getComputedStyle(tools).display,width:rect.width,height:rect.height,role:tools.getAttribute('role'),modal:tools.getAttribute('aria-modal'),messages:panel.querySelector('.messages').getBoundingClientRect().width,composerBottom:panel.querySelector('.composer').getBoundingClientRect().bottom,viewport:innerWidth}})()`);
        assert.equal(drawer.display,"flex",`${width}px booking controls open as drawer`);
        assert.equal(drawer.role,"dialog",`${width}px drawer has dialog role`);
        assert.equal(drawer.modal,"true",`${width}px drawer is modal`);
        assert(drawer.width >= 300 && drawer.width <= 440,`${width}px drawer is usable without horizontal clipping: ${JSON.stringify(drawer)}`);
        assert(drawer.height > 400,`${width}px drawer fits available height: ${JSON.stringify(drawer)}`);
        assert(drawer.composerBottom <= 901,`${width}px composer remains in the workspace while drawer is open`);
        fs.writeFileSync(`/tmp/dbc-admin-rental-conversation-drawer-${width}.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        const controlsReachable = await browser.evaluate(`(() => {const panel=document.querySelector('.tools'),action=panel.querySelector('#drawer-extension-quote');panel.scrollTop=panel.scrollHeight;action.scrollIntoView({block:'nearest'});const r=action.getBoundingClientRect(),p=panel.getBoundingClientRect();return {scrollHeight:panel.scrollHeight,scrollTop:panel.scrollTop,actionVisible:r.top>=p.top&&r.bottom<=p.bottom,actionText:action.textContent.trim()}})()`);
        assert(controlsReachable.scrollTop > 0, `${width}px operations drawer scrolls to the remaining controls`);
        assert(controlsReachable.actionVisible, `${width}px extension action is reachable by scrolling: ${JSON.stringify(controlsReachable)}`);
        await browser.evaluate("document.querySelector('#drawer-extension-quote').click()");
        assert.equal(await browser.evaluate("document.querySelector('#drawer-action-status').textContent"),"Extension quote controls opened.",`${width}px drawer action responds`);
        fs.writeFileSync(`/tmp/dbc-admin-rental-conversation-drawer-controls-${width}.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        await browser.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        assert.equal(await browser.evaluate("document.querySelector('.tools').dataset.drawerOpen"),"false",`${width}px Escape closes drawer`);
        assert.equal(await browser.evaluate("document.activeElement.getAttribute('aria-label')"),"Booking controls",`${width}px focus returns to overflow control`);
        await browser.evaluate("document.querySelector('#booking-tools-open').click()");
        await browser.evaluate("document.querySelector('.toolsDrawerBackdrop').click()");
        assert.equal(await browser.evaluate("document.querySelector('.tools').dataset.drawerOpen"),"false",`${width}px outside click closes drawer`);
        await assertDrawerDocumentCards(browser, width);
      }
      console.log(`PASS rental conversation layout ${width}px: ${JSON.stringify({...state,toolsDisplay})}`);
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
    await delay(60);
    const mobileInitial = await browser.evaluate(`(() => {const panel=document.querySelector('.conversation'),messages=panel.querySelector('.messages'),composer=panel.querySelector('.composer'),rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};return {viewport:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,panel:rect(panel),messages:rect(messages),composer:rect(composer),toolsDisplay:getComputedStyle(panel.querySelector('.tools')).display}})()`);
    assert.equal(mobileInitial.documentWidth,390,`390px mobile conversation has no horizontal clipping: ${JSON.stringify(mobileInitial)}`);
    assert(mobileInitial.messages.height > 140,`390px mobile messages keep useful height: ${JSON.stringify(mobileInitial)}`);
    assert(mobileInitial.composer.bottom <= 845,`390px mobile composer remains visible: ${JSON.stringify(mobileInitial)}`);
    fs.writeFileSync("/tmp/dbc-admin-rental-conversation-mobile-390.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.evaluate("document.querySelector('#booking-tools-open').click()");
    await delay(50);
    const mobileDrawer = await browser.evaluate(`(() => {const tools=document.querySelector('.tools'),r=tools.getBoundingClientRect(),composer=document.querySelector('.composer').getBoundingClientRect();return {display:getComputedStyle(tools).display,width:r.width,height:r.height,role:tools.getAttribute('role'),modal:tools.getAttribute('aria-modal'),composerBottom:composer.bottom,scrollHeight:tools.scrollHeight}})()`);
    assert.equal(mobileDrawer.display,"flex",`390px admin controls open as drawer: ${JSON.stringify(mobileDrawer)}`);
    assert.equal(mobileDrawer.role,"dialog",`390px drawer exposes dialog semantics`);
    assert(mobileDrawer.width >= 350 && mobileDrawer.height > 500,`390px drawer has usable phone dimensions: ${JSON.stringify(mobileDrawer)}`);
    fs.writeFileSync("/tmp/dbc-admin-rental-conversation-drawer-mobile-390.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    const mobileControlsReachable = await browser.evaluate(`(() => {const panel=document.querySelector('.tools'),action=panel.querySelector('#drawer-extension-quote'),manage=panel.querySelector('[data-testid=drawer-manage-rental] summary');panel.scrollTop=panel.scrollHeight;action.scrollIntoView({block:'nearest'});const r=action.getBoundingClientRect(),p=panel.getBoundingClientRect(),m=manage.getBoundingClientRect();return {scrollTop:panel.scrollTop,actionVisible:r.top>=p.top&&r.bottom<=p.bottom,manageVisible:m.top>=p.top&&m.bottom<=p.bottom,manageText:manage.textContent.trim()}})()`);
    assert(mobileControlsReachable.scrollTop > 0 && mobileControlsReachable.actionVisible && mobileControlsReachable.manageVisible,`390px phone can scroll to Manage this rental and lower booking actions: ${JSON.stringify(mobileControlsReachable)}`);
    fs.writeFileSync("/tmp/dbc-admin-rental-conversation-drawer-mobile-controls-390.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
    assert.equal(await browser.evaluate("document.querySelector('.tools').dataset.drawerOpen"),"false",`390px Escape closes the drawer`);
    assert.equal(await browser.evaluate("document.activeElement.getAttribute('aria-label')"),"Booking controls",`390px focus returns to the overflow control`);
    await browser.evaluate("document.querySelector('#booking-tools-open').click()");
    await browser.evaluate("document.querySelector('.toolsDrawerClose').click()");
    assert.equal(await browser.evaluate("document.querySelector('.tools').dataset.drawerOpen"),"false",`390px visible close button closes the drawer`);
    await assertDrawerDocumentCards(browser, 390);
    for (const width of [360, 320]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height:844, deviceScaleFactor:1, mobile:true });
      await delay(50);
      const narrow = await browser.evaluate(`(() => {const panel=document.querySelector('.conversation'),name=panel.querySelector('.identity h3'),identity=panel.querySelector('.identity').getBoundingClientRect(),actions=panel.querySelector('.headerActions').getBoundingClientRect(),composer=panel.querySelector('.composer').getBoundingClientRect();return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,nameWidth:name.getBoundingClientRect().width,nameScroll:name.scrollWidth,identity:{right:identity.right,bottom:identity.bottom},actions:{left:actions.left,top:actions.top},composerBottom:composer.bottom}})()`);
      assert.equal(narrow.documentWidth,width,`${width}px chat has no horizontal clipping: ${JSON.stringify(narrow)}`);
      assert(narrow.nameWidth > 40 && narrow.nameScroll <= narrow.nameWidth + 1,`${width}px renter name stays readable without overflow: ${JSON.stringify(narrow)}`);
      assert(narrow.actions.top >= narrow.identity.bottom - 1 || narrow.actions.left >= narrow.identity.right - 1,`${width}px booking controls do not overlap renter identity: ${JSON.stringify(narrow)}`);
      assert(narrow.composerBottom <= 845,`${width}px composer remains visible: ${JSON.stringify(narrow)}`);
      fs.writeFileSync(`/tmp/dbc-admin-rental-conversation-mobile-${width}.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format:"png" })).data, "base64"));
      await assertDrawerDocumentCards(browser, width);
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width:768, height:1024, deviceScaleFactor:1, mobile:true });
    await delay(60);
    const tablet = await browser.evaluate(`(() => ({width:innerWidth,documentWidth:document.documentElement.scrollWidth,conversationWidth:document.querySelector('.conversation').getBoundingClientRect().width,composerBottom:document.querySelector('.composer').getBoundingClientRect().bottom}))()`);
    assert.equal(tablet.documentWidth,768,`768px renter conversation has no horizontal clipping: ${JSON.stringify(tablet)}`);
    await assertDrawerDocumentCards(browser, 768);
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:700, deviceScaleFactor:1, mobile:true });
    await delay(60);
    const mobileShort = await browser.evaluate(`(() => {const panel=document.querySelector('.conversation'),messages=panel.querySelector('.messages'),composer=panel.querySelector('.composer'),rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};return {viewport:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,panel:rect(panel),messages:rect(messages),composer:rect(composer)}})()`);
    assert.equal(mobileShort.documentWidth,390,`390x700 conversation has no horizontal clipping: ${JSON.stringify(mobileShort)}`);
    assert(mobileShort.composer.bottom <= 701,`390x700 mobile composer stays above the bottom toolbar: ${JSON.stringify(mobileShort)}`);
    fs.writeFileSync("/tmp/dbc-admin-rental-conversation-mobile-390x700.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
    await delay(60);
    const mobileRestored = await browser.evaluate(`(() => {const panel=document.querySelector('.conversation'),composer=panel.querySelector('.composer'),r=composer.getBoundingClientRect();return {viewport:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,composerBottom:r.bottom}})()`);
    assert.equal(mobileRestored.documentWidth,390,`restored mobile width remains unclipped: ${JSON.stringify(mobileRestored)}`);
    assert(mobileRestored.composerBottom <= 845,`restored mobile composer stays visible: ${JSON.stringify(mobileRestored)}`);
    fs.writeFileSync("/tmp/dbc-admin-rental-conversation-mobile-restored.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    console.log(`PASS mobile rental conversation viewport resize: ${JSON.stringify({ initial:mobileInitial, short:mobileShort, restored:mobileRestored })}`);
  } finally {
    if (browser) { browser.close(); await fetch(`http://127.0.0.1:${cdpPort}/json/close/${browser.tabId}`).catch(() => {}); }
    if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
