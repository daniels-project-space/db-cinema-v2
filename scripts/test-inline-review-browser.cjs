const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function captureFull(client, width, filename) {
  const size = (await client.cmd("Page.getLayoutMetrics")).cssContentSize;
  const screenshot = await client.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: Math.ceil(size.height), scale: 1 } });
  fs.writeFileSync(filename, Buffer.from(screenshot.data, "base64"));
}

async function assertReviewIntro(client, width) {
  const { text } = await client.evaluate(`(() => {
    const card = document.querySelector('[data-testid="rental-review-form"]');
    const text = [...card.querySelectorAll('header p, header h3')].map(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return {
        content: element.textContent.trim(),
        lines: [...range.getClientRects()].map(line => ({ left: line.left, right: line.right, center: line.left + line.width / 2 })),
      };
    });
    return { text };
  })()`);
  assert.equal((text.map(line => line.content).join(" ").match(/your feedback/gi) || []).length, 1, "The form displays Your feedback once across its entire introduction");
  const alignment = await client.evaluate(`(() => {
    const card = document.querySelector('[data-testid="rental-review-form"]');
    const bounds = card.getBoundingClientRect();
    const glyph = card.querySelector('[data-testid="review-aperture"]').getBoundingClientRect();
    const heading = card.querySelector('header h3');
    const range = document.createRange(); range.selectNodeContents(heading);
    const title = range.getBoundingClientRect();
    const stars = [...card.querySelectorAll('[aria-label="Rental rating"] button')];
    const first = stars[0].getBoundingClientRect(), last = stars.at(-1).getBoundingClientRect();
    return { center: bounds.left + bounds.width / 2, glyph: glyph.left + glyph.width / 2,
      title: title.left + title.width / 2, stars: (first.left + last.right) / 2 };
  })()`);
  assert([alignment.glyph, alignment.title, alignment.stars].every(center => Math.abs(center - alignment.center) <= 2),
    `Review aperture, title and stars align to the card centre at ${width}px: ${JSON.stringify(alignment)}`);
  const invitation = await client.evaluate(`(() => {
    const card = document.querySelector('[data-testid="rental-review-invitation"]');
    const cardBox = card.getBoundingClientRect();
    const [heading, button] = [...card.querySelectorAll('h3, button')].map(element => element.getBoundingClientRect());
    const trail = card.querySelector('[data-testid="review-invitation-trail"]').getBoundingClientRect();
    return { center: cardBox.left + cardBox.width / 2, heading: heading.left, button: button.left, trail: trail.left, buttonHeight: button.height, copy: card.innerText };
  })()`);
  assert(invitation.buttonHeight >= 44 && Math.abs(invitation.heading-invitation.button)<1 && invitation.heading < invitation.trail && Math.abs(invitation.trail-invitation.center)<1, `Invitation heading and action align on the left with artwork on the right at ${width}px: ${JSON.stringify(invitation)}`);
  assert.doesNotMatch(invitation.copy, /Your feedback|How was your rental[?]/i, "The invitation avoids repeating the review form heading");
  const receipt = await client.evaluate(`(() => {
    const card = document.querySelector('[data-testid="rental-review-receipt"]');
    const bounds = card.getBoundingClientRect();
    const text = [...card.querySelectorAll('h3, p')].map(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return [...range.getClientRects()].map(line => line.left + line.width / 2);
    }).flat();
    return { center: bounds.left + bounds.width / 2, text, copy: card.innerText };
  })()`);
  assert.equal((receipt.copy.match(/review received/gi) || []).length, 1, "The receipt states its status once");
  assert(receipt.text.length > 0 && receipt.text.every(center => Math.abs(center - receipt.center) < 2), `Receipt text is centered at ${width}px: ${JSON.stringify(receipt)}`);
  for (const { content, lines } of text) {
    assert(lines.length > 0 && lines.every(line => Math.abs(line.center - alignment.center) < 2),
      `"${content}" is centered at ${width}px: ${JSON.stringify(lines)}`);
  }
}

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {BookingReview} from './src/components/account/BookingReview';import {AutomatedRentalMessageCard,ReturnCareGuidanceCard} from './src/components/rentals/AutomatedRentalMessageCard';const root=createRoot(document.getElementById('root'));window.renderReviewFixture=(token='fixture-renter')=>root.render(<main style={{padding:16}}><AutomatedRentalMessageCard eyebrow="Return reminder" title="Return checklist" status="Scheduled" tone="neutral" kind="reminder" reminderType="return" checklist={["Pack all rented items and included accessories.","Use supplied cases and padding where provided.","Use the agreed handover point."]}><p>Scheduled return is at 17:00 London time. Items: 1× Sony FX3 camera.</p></AutomatedRentalMessageCard><BookingReview token="fixture-renter" bookingId="fixture-invitation"/><BookingReview inline token={token} bookingId="fixture-rental"/><BookingReview reviewed token="fixture-renter" bookingId="fixture-receipt"/><ReturnCareGuidanceCard onReply={()=>window.teamHelpClicked=(window.teamHelpClicked||0)+1}/></main>);window.renderReviewFixture();`, resolveDir: process.cwd(), loader: "jsx" }, alias: { "@": path.join(process.cwd(), "src") }, bundle: true, write: false, outdir: "out", loader: { ".css": "local-css" }, plugins: [{ name: "fixture", setup(build) {
    build.onResolve({ filter: /^convex\/react$|_generated\/api$/ }, args => ({ path: args.path, namespace: "fixture" }));
    build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "jsx", resolveDir: process.cwd(), contents: args.path === "convex/react" ? `import {useSyncExternalStore} from 'react';const defaultState={eligible:true,reviewed:false,encoreEligible:false,profilePhotoAvailable:true,profilePhotoId:'fixture-avatar',profilePhotoUrl:'/db-cinema-logo.png'};const receiptState={eligible:false,reviewed:true,reviewStatus:'pending'};const subscribe=fn=>{window.addEventListener('fixture-review-status',fn);return()=>window.removeEventListener('fixture-review-status',fn)};export const useQuery=(_query,args)=>useSyncExternalStore(subscribe,()=>args?.bookingId==='fixture-rental'?window.reviewReadUnavailable?window.reviewReadUnavailable==='error'?window.reviewReadError:undefined:window.fixtureReviewStatus??defaultState:args?.bookingId==='fixture-receipt'?receiptState:defaultState);export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useAction=()=>async()=>{};export const useMutation=ref=>async args=>{if(ref==='withdraw-photo'){window.photoRemovalCalls=(window.photoRemovalCalls||0)+1;return window.photoRemovalShouldFail?null:{photoPublic:false};}window.calls.push(args);if(window.holdReviewSubmit)return new Promise(resolve=>{window.finishReviewSubmit=resolve});return {ok:true,status:'pending'}};` : `export const api={reviewInvitations:{eligibility:'eligibility'},reviewActions:{checkEligibility:'check'},reviews:{submitNative:'submit',withdrawNativePhoto:'withdraw-photo'}};` }));
  } }] });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (request.url === "/db-cinema-logo.png") { response.setHeader("content-type", "image/png"); return response.end(fs.readFileSync("public/db-cinema-logo.png")); }
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(process.cwd(), "public", request.url))); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles.find(file => file.path.endsWith(".js")).text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync("src/app/fonts.css", "utf8") + "\n" + css.css + "\n" + (bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "") + '\nbody{font-family:Inter,"Inter Fallback",sans-serif}'); }
    response.setHeader("content-type", "text/html"); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-inline-review-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: temporary, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=rental-review-form]")'); attempt++) await wait(100);
    await client.evaluate(`document.fonts.ready`);
    assert.equal(await client.evaluate(`location.pathname`), "/", "explicit local review fixture route");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-return-checklist"]')?.querySelectorAll('li').length`), 3, "the return card shows its three concise handover steps");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="return-care-guidance-card"]').textContent`), /supplied case.*routine dirt and minor removable marks are excluded from damage claims/i, "care guidance is limited to the agreed return-case and dirt terms");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="return-care-guidance-card"] h4')?.textContent`), /No routine cleaning needed/i, "the native care card directly answers the question");
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="return-care-guidance-card"]').textContent`), /professionally clean|inspect all gear|set up the gear/i, "the care tile does not promise staff cleaning or setup");
    assert.equal(await client.evaluate(`(() => {
      const card = document.querySelector('[data-testid="return-care-guidance-card"]');
      const action = card.querySelector('[data-testid="return-care-team-reply"]');
      const rows = card.querySelector('header + div');
      const actionBounds = action.getBoundingClientRect();
      return rows.querySelectorAll('p > svg').length === 2
        && actionBounds.height >= 44
        && actionBounds.width <= rows.getBoundingClientRect().width + 1
        && card.scrollWidth <= card.clientWidth + 1;
    })()`), true, "return care has one full-width, touch-sized action alongside two illustrated rows");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-review-invitation"] button')`), true, "an eligible renter sees the post-rental invitation");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-receipt"]')?.textContent.includes('Review received')`), true, "the receipt shows the waiting-for-review state without fabricated review content");
    const pressEnter = async () => {
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", windowsVirtualKeyCode: 13 });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    };
    await client.evaluate(`document.querySelector('[data-testid="review-invitation-action"]').focus()`);
    await pressEnter();
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-form"]').length`), 2, "invitation action opens the review form inside that chat message");
    assert.equal(await client.evaluate(`document.activeElement?.textContent`), 'How was your rental?', 'Keyboard focus follows the invitation into the review form');
    await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent.includes('Cancel')).focus()`);
    await pressEnter();
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-review-invitation"]')`), true, "cancelling the draft restores the invitation without changing eligibility");
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`), 'review-invitation-action', 'Cancel returns keyboard focus to Leave a review');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="automated-rental-message-card"]').textContent`), /17:00 London time.*Sony FX3 camera/);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="automated-rental-message-card"]').textContent`), /set up the gear|clean the gear/i, "the return message does not claim that DB Cinema sets up or cleans equipment");
    assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="rental-review-form"]')).fontFamily`), /Inter/, "the review uses the site sans role");
    assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`), true, "vendored site font loaded");
    assert(parseFloat(await client.evaluate(`getComputedStyle(document.querySelector('[aria-label="Your rental review"]')).fontSize`)) >= 16, "review typing avoids iOS focus zoom");
    await captureFull(client, 320, "/tmp/dbc-review-cards-320.png");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=review-aperture] [data-testid=chat-aperture-blades]")'), true);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="review-header"]').textContent`), /Your feedback.*How was your rental\?.*A quick rating helps us improve/i, "the review heading matches the selected message render");
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]').getAttribute('placeholder')`), "How was the gear and service?");
    assert.match(await client.evaluate('document.querySelector("[data-testid=rental-review-form]").textContent'), /Ratings may count toward Encore after a qualifying clean rental/i, "The form keeps the concise Encore disclosure");
    await assertReviewIntro(client, 320);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-review-form] input[type=checkbox]").checked'), false, "Public profile-photo sharing is optional and off by default");
    assert.equal(await client.evaluate('document.querySelectorAll("[aria-label=\\"Rental rating\\"] button").length'), 5);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[aria-label="Rental rating"] button')].every(button=>{const rect=button.getBoundingClientRect();return rect.width>=44&&rect.height>=44})`), true, 'Every rating has a phone-friendly touch target');
    await client.evaluate(`document.querySelector('[aria-label="1 star"]').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`);
    assert.deepEqual(await client.evaluate(`({active:document.activeElement.getAttribute('aria-label'), checked:document.activeElement.getAttribute('aria-checked'), tabStops:document.querySelectorAll('[role="radiogroup"] [tabindex="0"]').length})`),
      {active:"2 stars",checked:"true",tabStops:1},"Arrow keys move and select within the single-stop rating group");
    await client.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))`);
    assert.equal(await client.evaluate(`document.activeElement.getAttribute('aria-label')`),"5 stars");
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent.includes('Send review')).disabled`), true);
    const reviewLengthState = await client.evaluate(`(() => {
      const field=document.querySelector('[aria-label="Your rental review"]');
      const hint=document.getElementById(field.getAttribute('aria-describedby'));
      return hint.textContent;
    })()`);
    assert.equal(reviewLengthState,"10 characters minimum");
    const actionLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-review-form"]'),button=[...card.querySelectorAll('button')].find(element=>element.textContent.includes('Send review')),cardBox=card.getBoundingClientRect(),buttonBox=button.getBoundingClientRect();return{height:buttonBox.height,left:buttonBox.left,right:buttonBox.right,cardLeft:cardBox.left,cardRight:cardBox.right,copy:card.innerText}})()`);
    assert(actionLayout.height>=44&&actionLayout.left>=actionLayout.cardLeft&&actionLayout.right<=actionLayout.cardRight&&actionLayout.right-actionLayout.left>=actionLayout.cardRight-actionLayout.cardLeft-36,`Review action is full-width, touch-sized and contained: ${JSON.stringify(actionLayout)}`);
    assert.match(actionLayout.copy,/Show my profile photo with this review[\s\S]*Approved reviews show your display name/i,'The form explains publication and offers an explicit photo choice');
    const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-inline-review-320.png", Buffer.from(screenshot.data, "base64"));
    for (const width of [390, 430, 768]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width <= 430 }); await wait(120);
      const responsive = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-review-form"]'),box=card.getBoundingClientRect(),starGroup=card.querySelector('[aria-label="Rental rating"]'),starBox=starGroup.getBoundingClientRect(),stars=[...starGroup.querySelectorAll('button')].map(button=>{const r=button.getBoundingClientRect();return{width:r.width,height:r.height,left:r.left,right:r.right}}),input=card.querySelector('textarea').getBoundingClientRect(),reviewCards=[...document.querySelectorAll('[data-testid="rental-review-invitation"],[data-testid="rental-review-form"],[data-testid="rental-review-receipt"]')].map(node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,height:r.height}});return{overflow:document.documentElement.scrollWidth>innerWidth,card:{left:box.left,right:box.right,width:box.width,center:box.left+box.width/2},starBox:{left:starBox.left,right:starBox.right,center:starBox.left+starBox.width/2},reviewCards,stars,input:{left:input.left,right:input.right,width:input.width}}})()`);
      assert.equal(responsive.overflow, false, `Review form has no overflow at ${width}px`);
      assert(responsive.card.left >= 0 && responsive.card.right <= width && responsive.input.left >= 0 && responsive.input.right <= width, `Form and input fit within ${width}px: ${JSON.stringify(responsive)}`);
      assert(responsive.reviewCards.every(card => card.left >= 0 && card.right <= width && card.width <= 860), `Invitation, form and receipt fit within ${width}px: ${JSON.stringify(responsive.reviewCards)}`);
      assert(responsive.stars.every(target => target.width >= 44 && target.height >= 44 && target.left >= 0 && target.right <= width), `Star targets remain reachable at ${width}px`);
      await assertReviewIntro(client, width);
      const responsiveImage = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`/tmp/dbc-inline-review-${width}.png`, Buffer.from(responsiveImage.data, "base64"));
      await captureFull(client, width, `/tmp/dbc-review-cards-${width}.png`);
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false }); await wait(120);
    await captureFull(client, 1280, "/tmp/dbc-review-cards-1280.png");
    const desktop = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-review-form"]'),box=card.getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,left:box.left,right:box.right,width:box.width}})()`);
    assert.equal(desktop.overflow,false,'Desktop review has no horizontal overflow');
    assert(desktop.left>=0 && desktop.right<=1280,'Desktop review stays inside the viewport');
    assert(desktop.width >= 700,'The inline review can use the available desktop chat width');
    await assertReviewIntro(client, 1280);
    const desktopImage=await client.cmd("Page.captureScreenshot",{format:"png"}); fs.writeFileSync("/tmp/dbc-inline-review-desktop.png",Buffer.from(desktopImage.data,"base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false }); await wait(120);
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth>innerWidth`), false, "the return checklist and review card also fit 1440px desktop");
    const reviewCards1440 = await client.evaluate(`([...document.querySelectorAll('[data-testid="rental-review-invitation"],[data-testid="rental-review-form"],[data-testid="rental-review-receipt"]')].every(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width<=860}))`);
    assert.equal(reviewCards1440, true, "invitation, form and receipt all fit at 1440px");
    await assertReviewIntro(client, 1440);
    await captureFull(client, 1440, "/tmp/dbc-review-cards-1440.png");
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate('getComputedStyle(document.querySelector("[data-testid=review-aperture] [data-testid=chat-aperture-orbit]")).animationName'),'none','The aperture orbit stops for reduced motion');
    assert.equal(await client.evaluate('getComputedStyle(document.querySelector("[data-testid=review-aperture] [data-testid=chat-aperture-blades]")).animationName'),'none','The aperture blades stop for reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 700, deviceScaleFactor: 1, mobile: true }); await wait(120);
    const stableHeightBeforeRating = await client.evaluate(`document.querySelector('[data-testid="rental-review-form"]').getBoundingClientRect().height`);
    await client.evaluate(`document.querySelector('[aria-label="4 stars"]').click();(()=>{const input=document.querySelector('[aria-label="Your rental review"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'x'.repeat(2000));input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(80);
    const stableHeightAfterRating = await client.evaluate(`document.querySelector('[data-testid="rental-review-form"]').getBoundingClientRect().height`);
    assert(Math.abs(stableHeightAfterRating-stableHeightBeforeRating)<1, "selecting a star does not move or resize the chat card");
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]').value.length`), 2000, 'The full allowed review length remains editable on a phone');
    const checkLengthHint = value => client.evaluate(`(() => {
      const field=document.querySelector('[aria-label="Your rental review"]');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(value)});
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    const readLengthHint = () => client.evaluate(`(() => {
      const field=document.querySelector('[aria-label="Your rental review"]');
      const hint=document.getElementById(field.getAttribute('aria-describedby')).textContent;
      const disabled=[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent.includes('Send review')).disabled;
      return {hint,disabled};
    })()`);
    assert.deepEqual(await readLengthHint(),{hint:"0 characters left",disabled:false});
    for (const [draft, hint, disabled] of [["   ","10 characters minimum",true],["  123456789 ","1 more character",true],["1234567890","",false],["x".repeat(1999),"1 character left",false]]) {
      await checkLengthHint(draft);
      assert.deepEqual(await readLengthHint(),{hint,disabled});
    }
    assert.equal(await client.evaluate("document.documentElement.scrollWidth > innerWidth"), false, 'Long review text does not widen the page');
    const longText = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-inline-review-long-320.png", Buffer.from(longText.data, "base64"));
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Your rental review"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Great gear and helpful service.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').click()`); await wait(40);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="4 stars"]').getAttribute('aria-checked')`), "true");
    assert.equal(await client.evaluate("document.documentElement.scrollWidth > innerWidth"), false);
    const filled = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-inline-review-filled-320.png", Buffer.from(filled.data, "base64"));
    await client.evaluate(`document.querySelector('[data-testid="return-care-team-reply"]').click()`);
    assert.equal(await client.evaluate("window.teamHelpClicked"), 1, "the return guidance action opens the chat reply callback");
    await client.evaluate(`window.reviewReadError=new Error('Read failed');window.reviewReadUnavailable='error';window.dispatchEvent(new Event('fixture-review-status'))`);
    for (let attempt = 0; attempt < 30 && !await client.evaluate(`document.body.innerText.includes('Check review status again')`); attempt++) await wait(50);
    const interruptedDraft = await client.evaluate(`(() => {
      const form = document.querySelector('[data-testid="rental-review-form"]');
      return {
        text: form?.querySelector('textarea').value,
        selected: form?.querySelector('[aria-label="4 stars"]').getAttribute('aria-checked'),
        photo: form?.querySelector('input[type="checkbox"]').checked,
        sendDisabled: form?.querySelector('button[aria-disabled]').disabled,
      };
    })()`);
    assert.deepEqual(interruptedDraft, { text: "Great gear and helpful service.", selected: "true", photo: true, sendDisabled: true }, "A temporary eligibility read failure keeps an unsent draft visible and blocks sending");
    await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent==='Check review status again').click()`);
    await client.evaluate(`window.reviewReadUnavailable=false;window.dispatchEvent(new Event('fixture-review-status'))`);
    for (let attempt = 0; attempt < 30 && await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]').disabled`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]').disabled`), false, "Successful recheck allows sending the preserved draft");
    await client.evaluate(`window.fixtureReviewStatus={eligible:true,reviewed:false,profilePhotoAvailable:true,profilePhotoId:'replacement-avatar',profilePhotoUrl:'/db-cinema-logo.png'};window.dispatchEvent(new Event('fixture-review-status'))`);
    await wait(60);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').checked`), false, "A replacement profile upload requires fresh consent");
    assert.equal(await client.evaluate(`document.body.innerText.includes('Your profile photo changed. Choose the new photo')`), true, "The form explains why the previous photo choice was cleared");
    await client.evaluate(`window.fixtureReviewStatus=undefined;window.dispatchEvent(new Event('fixture-review-status'))`);
    await wait(60);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').checked`), false);
    await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').click()`);
    await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').scrollIntoView({block:'center',behavior:'instant'})`);
    const photoConsent = await client.cmd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync("/tmp/dbc-inline-review-photo-consent-320.png", Buffer.from(photoConsent.data, "base64"));
    await client.evaluate(`(()=>{window.holdReviewSubmit=true;const button=[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Send review'));button.click();button.click();})()`); await wait(80);
    assert.equal(await client.evaluate("window.calls.length"), 1, "rapid repeated submit clicks create only one review mutation");
    assert.deepEqual(await client.evaluate("window.calls"), [{ token: "fixture-renter", bookingId: "fixture-rental", rating: 4, text: "Great gear and helpful service.", showProfilePhoto: true, profilePhotoId: "fixture-avatar" }]);
    const pendingDraft = await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="rental-review-form"]'),photo=form.querySelector('input[type="checkbox"]'),star=form.querySelector('[aria-label="1 star"]');star.click();photo.click();return {text:form.querySelector('textarea').value,readOnly:form.querySelector('textarea').readOnly,photo:photo.checked,photoDisabled:photo.disabled,starDisabled:star.disabled,rating:form.querySelector('[aria-label="4 stars"]').getAttribute('aria-checked')};})()`);
    assert.deepEqual(pendingDraft,{text:"Great gear and helpful service.",readOnly:true,photo:true,photoDisabled:true,starDisabled:true,rating:"true"},"The displayed rating, text and optional photo consent stay identical to the payload while saving");
    await client.evaluate(`window.holdReviewSubmit=false;window.finishReviewSubmit({ok:true,status:'pending'})`);
    for (let attempt=0;attempt<30&&!await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-receipt"]').length===2`);attempt++) await wait(50);
    assert.match(await client.evaluate("document.body.textContent"), /Review received\s*The team will check it before it appears on the site/);
    await client.evaluate(`window.fixtureReviewStatus={eligible:true,reviewed:false,profilePhotoAvailable:true,profilePhotoId:'fixture-avatar',profilePhotoUrl:'/db-cinema-logo.png',reviewStatus:'rejected',rejectedReview:{submissionDate:101,rating:4,text:'Great gear and helpful service.',showProfilePhoto:true,feedback:'Please remove personal contact details.'}};window.dispatchEvent(new Event('fixture-review-status'))`);
    for (let attempt = 0; attempt < 30 && !await client.evaluate(`document.body.innerText.includes('Please revise your review')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]')?.value`), "Great gear and helpful service.", "A live rejection replaces the locally saved receipt with the existing draft");
    assert.match(await client.evaluate("document.body.innerText"),/Please remove personal contact details/,"Shared feedback is visible beside the editable draft");
    const feedbackFits = await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="rental-review-form"]'),feedback=[...form.querySelectorAll('p')].find(element=>element.textContent.includes('Please remove personal contact details'));feedback.scrollIntoView({block:'center'});return feedback.scrollWidth===feedback.clientWidth})()`);
    assert.equal(feedbackFits,true,"Shared feedback fits inside the narrow review card");
    await wait(450);
    const revisionScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync("/tmp/dbc-inline-review-revision.png", Buffer.from(revisionScreenshot.data, "base64"));
    await client.evaluate(`window.holdReviewSubmit=true;window.reviewReadError=new Error('Read failed');const originalTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>originalTimer(fn,ms===45000?20:ms===15000?100:ms,...args);document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]').click()`);
    for (let attempt=0;attempt<30&&!await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]')?.textContent.includes('Send review again')`);attempt++) await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]')?.textContent??''`),/Send review again/,'The stalled review can be retried');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]')?.value`),"Great gear and helpful service.","The timed-out review retains its draft");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] textarea').readOnly`),false,"An editable draft returns after the current status is read");
    await client.evaluate(`window.reviewReadUnavailable='loading';window.dispatchEvent(new Event('fixture-review-status'))`);
    await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]')?.value`),"Great gear and helpful service.","The background status read keeps the draft visible");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]').disabled`),true,"Submission waits for current eligibility");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]').disabled`),true,"Photo consent stays locked while submission is reconciled");
    for (let attempt=0;attempt<30&&!await client.evaluate(`document.body.innerText.includes('Check review status again')`);attempt++) await wait(50);
    assert.match(await client.evaluate(`document.body.innerText`),/Check review status again/,"A silent status read eventually offers retry beside the draft");
    const callsBeforeReadRetry = await client.evaluate('window.calls.length');
    await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent==='Check review status again').click()`);
    assert.equal(await client.evaluate('window.calls.length'),callsBeforeReadRetry,"Retrying the silent read does not resend the draft");
    await client.evaluate(`window.reviewReadUnavailable='error';window.dispatchEvent(new Event('fixture-review-status'))`);
    await wait(50);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].some(button=>button.textContent==='Check review status again')`),true,"A failed status read offers a recovery action beside the draft");
    await client.evaluate(`window.finishReviewSubmit({ok:true,status:'pending'})`);
    for(let i=0;i<30&&!await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-receipt"]').length===2`);i++)await wait(50);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-receipt"]').length`),2,"The original late receipt replaces the same timed-out revision");
    assert.equal(await client.evaluate('window.calls.length'),callsBeforeReadRetry,"Confirmation does not resend the review");
    assert.equal(await client.evaluate('window.calls.at(-1).revisionOf'),101,"A revised review is sent against the submission the renter edited");
    await client.evaluate(`window.reviewReadUnavailable=false;window.fixtureReviewStatus={...window.fixtureReviewStatus,rejectedReview:{submissionDate:102,rating:2,text:'A newer saved review from another tab.',showProfilePhoto:false,feedback:'Please revise this newer review.'}};window.dispatchEvent(new Event('fixture-review-status'))`);
    for(let i=0;i<30&&!await client.evaluate(`document.body.innerText.includes('Load latest review')`);i++)await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]').value`),"Great gear and helpful service.","The new decision does not overwrite the old draft without a click");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]').disabled`),true,"The older draft cannot be submitted against the new rejection");
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Load latest review').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]').value`),"A newer saved review from another tab.");
    assert.match(await client.evaluate('document.body.innerText'),/Please revise this newer review/);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] input[type=checkbox]').checked`),false,"Loading a newer draft uses its own photo consent");
    await client.evaluate(`window.holdReviewSubmit=false;document.querySelector('[data-testid="rental-review-form"] button[aria-disabled]').click()`);
    for(let i=0;i<30&&await client.evaluate('window.calls.length')===callsBeforeReadRetry;i++)await wait(50);
    assert.equal(await client.evaluate('window.calls.at(-1).revisionOf'),102,"The loaded draft submits against the current rejection");
    await client.evaluate(`window.reviewReadUnavailable=false;window.fixtureReviewStatus={eligible:true,reviewed:false,profilePhotoAvailable:false};window.renderReviewFixture('second-session')`);
    for (let attempt=0;attempt<30&&await client.evaluate(`document.querySelector('[aria-label="Your rental review"]')?.value!==''`);attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your rental review"]')?.value`),"","An account change resets review draft state for the same booking slot");
    assert.equal(await client.evaluate(`Boolean(document.querySelector('[data-testid="rental-review-form"] input[type="checkbox"]'))`),false,"An account without an eligible uploaded profile photo cannot opt into sharing one");
    await client.evaluate(`window.finishReviewSubmit({ok:true,status:'pending'})`);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-review-receipt"]').length`),1,"A late receipt cannot appear under the new account");
    const removePhotoButton=`[...document.querySelectorAll('[data-testid="rental-review-receipt"] button')].find(button=>button.textContent==='Remove photo from review')`;
    await client.evaluate(`window.fixtureReviewStatus={eligible:false,reviewed:true,reviewStatus:'approved',photoPublic:true};window.photoRemovalShouldFail=true;window.dispatchEvent(new Event('fixture-review-status'))`);
    for (let attempt=0;attempt<30&&!await client.evaluate(`Boolean(${removePhotoButton})`);attempt++) await wait(50);
    await client.evaluate(`(${removePhotoButton}).click()`);
    for (let attempt=0;attempt<30&&!await client.evaluate(`document.body.innerText.includes('Couldn’t confirm photo removal')`);attempt++) await wait(50);
    assert.equal(await client.evaluate(`Boolean(${removePhotoButton})`),true,'An uncertain response leaves the action available');
    await client.evaluate(`window.photoRemovalShouldFail=false;(${removePhotoButton}).click()`);
    for (let attempt=0;attempt<30&&!await client.evaluate(`document.body.innerText.includes('Photo removed from this review')`);attempt++) await wait(50);
    assert.equal(await client.evaluate(`Boolean(${removePhotoButton})`),false);
    assert.equal(await client.evaluate(`window.photoRemovalCalls`),2);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Review published"]')?.textContent.includes('Your review is now visible on the site.')`),true,'Photo withdrawal leaves the published receipt available');
    await client.evaluate(`window.reviewReadUnavailable='loading';window.dispatchEvent(new Event('fixture-review-status'))`);
    await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Review published"]')`),true,"A refresh keeps the last confirmed publication status");
    assert.equal(await client.evaluate(`Boolean(${removePhotoButton})`),false,"An unavailable read does not expose a photo action");

    console.log("PASS inline review and return checklist: frosted cards, rating/text submission, timeout recovery, account isolation, reduced motion and responsive 320–1440px layout; synthetic data only.");
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await wait(200); await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
