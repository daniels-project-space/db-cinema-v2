const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const root = path.resolve(__dirname, "..");
const cssPath = path.join(root, "src/components/rentals/RentalVerificationMessageCard.module.css");
const css = fs.readFileSync(cssPath, "utf8");
const classes = [...new Set([...css.matchAll(/\.([A-Za-z_][\w-]*)/g)].map(match => match[1]))];
const membershipSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const h = (s) => JSON.stringify(s);

(async () => {
  const bundle = await esbuild.build({
    stdin: { contents: `import React from "react";import{createRoot}from"react-dom/client";import{RentalVerificationMessageCard}from"./src/components/rentals/RentalVerificationMessageCard";const day=86400000,now=Date.now(),current={approvedAt:now-day,expiresAt:now+89*day};const cases=[
      {id:"checking-result",status:"processing",providerChecking:true,detail:""},
      {id:"open-failure",status:"processing",checks:{identity:"approved",selfie:"approved",address:"waiting"},detail:"Verification could not open. Try again or contact the team from your rental conversation. Your payment and saved progress are unchanged."},
      {id:"load-failure",status:"processing",detail:"The verification page failed to load."},
      {id:"blank-page",status:"processing",detail:"The verification page is blank."},
      {id:"crashed-page",status:"requires_input",detail:"The secure check keeps crashing."},
      {id:"replace-address",status:"requires_input",checks:{identity:"approved",selfie:"approved",address:"requires_input"},failureNote:"Your proof of address is too old or has expired. Please use a recent, valid document.",detail:"Didit requested an update to your proof of address."},
      {id:"expired-session",status:"requires_input",checks:{identity:"approved",selfie:"approved",address:"requires_input"},failureNote:"The verification link expired. Start a new check before handover."},
      {id:"abandoned-session",status:"requires_input",checks:{identity:"approved",selfie:"approved",address:"waiting"},failureNote:"The verification was not completed. Start a new check before handover.",detail:"The secure check could not open."},
      {id:"expired-cutoff",status:"requires_input",windowClosed:true,failureNote:"The verification link expired. Start a new check before handover."},
      {id:"replace-id",status:"requires_input",checks:{identity:"requires_input",selfie:"approved",address:"approved"},failureNote:"We could not read your photo ID clearly enough to verify it. Please use a valid photo ID and make sure the whole document, your photo and details are clear and well lit.",detail:"Didit requested a clearer photo ID."},
      {id:"retry-allowed",status:"rejected",checks:{identity:"rejected",selfie:"approved",address:"approved"},failureNote:"We could not complete the verification. You can retry the unsuccessful steps or contact the team from your rental conversation.",detail:"Didit did not approve the photo ID."},
      {id:"retry-blocked",status:"rejected",checks:{identity:"rejected",selfie:"approved",address:"approved"},failureNote:"Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.",detail:"Didit did not approve the photo ID."},
      {id:"retry-blocked-open-error",status:"rejected",failureNote:"Didit cannot offer another attempt for this decision. Message our team in your rental conversation for help.",detail:"The secure check could not open."},
      {id:"manual-review-open-error",status:"manual_review",detail:"The secure check could not open."},
      {id:"window-closed",status:"requires_input",windowClosed:true,checks:{identity:"approved",selfie:"approved",address:"requires_input"},failureNote:"Your proof of address is too old or has expired. Please use a recent, valid document.",detail:"A replacement was requested."},
      {id:"retry-window-closed",status:"rejected",windowClosed:true,checks:{identity:"rejected",selfie:"approved",address:"approved"},failureNote:"We could not complete the verification. You can retry the unsuccessful steps or contact the team from your rental conversation."},
      {id:"manual-review",status:"manual_review",checks:{identity:"approved",selfie:"approved",address:"review"},detail:"Didit has referred the proof of address for review."},
      {id:"fresh-check",status:"requires_input",failureNote:"A new check is required before handover. Open verification to continue.",checks:{identity:"approved",selfie:"approved",address:"approved"}},
      {id:"approval-renewal",status:"requires_input",failureNote:"Your verification expired. Complete a new check before handover.",checks:{identity:"approved",selfie:"approved",address:"approved"}},
      {id:"approval-renewal-closed",status:"requires_input",windowClosed:true,failureNote:"Your verification expired. Complete a new check before handover."},
      {id:"pickup-renewal",status:"verified",pickupAttention:true,detail:"Your previous verification does not cover the current pickup time. Open verification to see when you can complete a new check."},
      {id:"verified",status:"verified",checks:{identity:"approved",selfie:"approved",address:"approved"},detail:"All required checks passed.",approval:current},
      {id:"verified-pending-booking",status:"verified",bookingConfirmationPending:true,approval:current},
      {id:"verified-past",status:"verified",approval:{approvedAt:now-91*day,expiresAt:now-day}},
      {id:"verified-future",status:"verified",approval:{approvedAt:now+day,expiresAt:now+91*day}},
      {id:"verified-invalid",status:"verified",approval:{approvedAt:now-day,expiresAt:now+80*day}},
      {id:"verified-no-dates",status:"verified"}
    ];createRoot(document.getElementById("root")).render(<main>{cases.map(item=><div key={item.id} className="fixture" data-fixture={item.id}><RentalVerificationMessageCard bookingId={item.id} status={item.status} providerChecking={item.providerChecking} bookingConfirmationPending={item.bookingConfirmationPending} windowClosed={item.windowClosed??false} pickupAttention={item.pickupAttention??false} checks={item.checks} failureNote={item.failureNote} detail={item.detail} approval={item.approval} onReply={()=>window.__replyCount++}/></div>)}</main>);`,
      resolveDir: root, loader: "tsx",
    },
    bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic",
    plugins: [{ name: "css-module-fixture", setup(build) {
      build.onResolve({ filter: /RentalVerificationMessageCard\.module\.css$/ }, args => ({ path: path.resolve(args.resolveDir, args.path), namespace: "verification-css-fixture" }));
      build.onLoad({ filter: /.*/, namespace: "verification-css-fixture" }, () => ({ contents: `export default ${JSON.stringify(Object.fromEntries(classes.map(name => [name, name])))}`, loader: "js" }));
    }}],
  });
  const globalCss = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8") + "\n" + globalCss.css + "\n" + css + "\nbody{font-family:Inter,\"Inter Fallback\",Arial,sans-serif}main{display:grid;gap:12px;padding:12px;max-width:920px;margin:0 auto}"); }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#101112;color:#f8f6f1"><div id="root"></div><script>window.__replyCount=0</script><script src="/bundle.js"></script>');
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-didit-recovery-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    if (process.env.DBC_VERIFICATION_REFERENCE_ONLY === "1") {
      for (const width of [390, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?reference=${width}` });
        for (let i = 0; i < 80 && !await client.evaluate(`location.search.includes('reference=${width}') && !!document.querySelector('[data-fixture="verified"] h4')`); i++) await wait(30);
        const layout = await client.evaluate(`(() => {
          const fixtures = [...document.querySelectorAll('.fixture')];
          fixtures.forEach(f => { f.style.display = ['checking-result','verified'].includes(f.dataset.fixture) ? 'block' : 'none'; });
          return ['checking-result','verified'].map(id => {
            const card = document.querySelector('[data-fixture="' + id + '"]');
            const title = card.querySelector('h4').getBoundingClientRect();
            const art = card.querySelector('[data-art]').getBoundingClientRect();
            return { fits: title.right <= art.left + 1 && art.top <= title.bottom && art.bottom >= title.top, width: art.width };
          });
        })()`);
        assert(layout.every(row => row.fits && row.width >= 58), `Reference shield beside heading at ${width}: ${JSON.stringify(layout)}`);
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-verification-reference-${width}.png`, Buffer.from(screenshot.data, "base64"));
      }
      console.log("PASS verification reference composition at 390px and 1280px");
      return;
    }
    if (process.env.DBC_DIDIT_EMBEDDED_RECOVERY_ONLY === "1") {
      for (const [width,height,bubble] of [[320,420,212],[390,460,260],[768,540,435],[1280,720,680]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?embedded=${width}`});
        const fixture=`document.querySelector('[data-fixture="replace-address"]')`;
        for(let i=0;i<80&&!await client.evaluate(`location.search.includes('embedded=${width}')&&!!(${fixture})`);i++)await wait(30);
        const layout=await client.evaluate(`(()=>{
          const fixture=${fixture},card=fixture.firstElementChild,checks=card.querySelector('[data-testid="chat-verification-checks"]'),link=card.querySelector('a');
          document.querySelectorAll('.fixture').forEach(item=>{item.style.display=item===fixture?'block':'none'});
          fixture.style.width='${bubble}px';
          checks.scrollIntoView({block:'center',behavior:'instant'});
          return {
            headerAlign:getComputedStyle(card.querySelector('header')).textAlign,
            hasArtwork:!!card.querySelector('[data-testid="verification-centered-artwork"]'),
            rows:[...checks.querySelectorAll('li')].map(row=>{
              const label=row.children[1],status=row.querySelector('strong'),labelBox=label.getBoundingClientRect(),pill=status.getBoundingClientRect(),box=row.getBoundingClientRect();
              const range=document.createRange();range.selectNodeContents(label);
              return {label:label.textContent,status:status.textContent,pillBorder:getComputedStyle(status).borderTopStyle,pillBackground:getComputedStyle(status).backgroundColor,pillRadius:parseFloat(getComputedStyle(status).borderTopLeftRadius),width:labelBox.width,lines:new Set([...range.getClientRects()].map(part=>Math.round(part.top))).size,fits:labelBox.left>=box.left&&pill.right<=box.right+1&&row.scrollWidth<=row.clientWidth+1};
            }),
            href:link.getAttribute('href'),
            actionHeight:link.getBoundingClientRect().height,
            overflow:card.scrollWidth>card.clientWidth+1,
          };
        })()`);
        const bounds=await client.evaluate(`(()=>{const box=document.querySelector('[data-fixture="replace-address"]').getBoundingClientRect();return {x:Math.max(0,box.x+scrollX-8),y:Math.max(0,box.y+scrollY-8),width:box.width+16,height:box.height+16,scale:1}})()`);
        fs.writeFileSync(`/tmp/dbc-chat-verification-embedded-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:true,clip:bounds})).data,"base64"));
        assert(!layout.overflow&&layout.actionHeight>=44&&layout.rows.every(row=>row.fits&&row.width>=90&&row.lines<=2),`Document checks remain readable in a ${bubble}px chat card: ${JSON.stringify(layout)}`);
        assert.equal(layout.headerAlign,'left','The status board heading aligns with the document rows');
        assert.equal(layout.hasArtwork,true,'The status board includes the framed aperture from the reference');
        assert(layout.rows.every(row=>row.pillRadius>=8&&row.pillBackground!=='rgba(0, 0, 0, 0)'),'Document statuses remain distinct pills');
        assert.equal(layout.href,"/account/verification/replace-address");
        assert.deepEqual(layout.rows.map(row=>row.status),["Passed","Passed","Upload needed"]);
      }
      console.log("PASS embedded verification document rows at four short viewport widths.");
      return;
    }
    for (const width of [320, 390, 768, 1280, 1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 1100, deviceScaleFactor: 1, mobile: width <= 430 });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?width=${width}` });
      const addressHero = '[data-fixture="replace-address"] [data-testid="verification-requires_input-card"]';
      for (let attempt = 0; attempt < 160 && !await client.evaluate(`location.search === '?width=${width}' && !!document.querySelector(${JSON.stringify(addressHero)})`); attempt++) await wait(50);
      assert.equal(await client.evaluate(`location.search`), `?width=${width}`);
      const recoveryArt = `document.querySelector(${JSON.stringify(addressHero)})`;
      assert(await client.evaluate(`(()=>{const card=${recoveryArt},header=card.querySelector('header'),art=header.querySelector('[data-testid="verification-centered-artwork"]'),heading=card.querySelector('h4'),rows=card.querySelector('[data-testid="chat-verification-checks"]'),c=card.getBoundingClientRect(),h=heading.getBoundingClientRect(),r=rows.getBoundingClientRect(),a=art?.getBoundingClientRect();return card.hasAttribute('data-status-board') && !!a && a.bottom<=h.top && h.bottom<=r.top && h.right<=c.right && h.left>=c.left && Math.abs((a.left+a.right)-(c.left+c.right))<=2 && getComputedStyle(header).textAlign==='left' && !!art.querySelector('[data-testid="chat-aperture-blades"]')})()`), "The status board centers the aperture and keeps the heading aligned with document rows");
      await client.cmd("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
      assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="verification-checking-artwork"] .artOrbit')).animationName`), "none");
      await client.cmd("Emulation.setEmulatedMedia", {features:[]});
      const state = await client.evaluate(`(()=>{const card=id=>document.querySelector('[data-fixture="'+id+'"] [data-testid^="verification-"]');const summarize=id=>{const c=card(id);return {title:c?.querySelector("h4")?.textContent,badge:c?.querySelector('[class*="badge"]')?.textContent,description:c?.querySelector('[class*="description"]')?.textContent,reason:c?.querySelector('[data-testid="verification-recovery-reason"]')?.innerText,timeline:c?.querySelector('[aria-label="Verification validity"]')?.innerText,links:[...c?.querySelectorAll("a")??[]].map(a=>({text:a.innerText,href:a.getAttribute("href")})),buttons:[...c?.querySelectorAll("button")??[]].map(b=>b.innerText),text:c?.innerText,overflow:c?c.scrollWidth>c.clientWidth:false}};return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,open:summarize("open-failure"),address:summarize("replace-address"),id:summarize("replace-id"),retry:summarize("retry-allowed"),blocked:summarize("retry-blocked"),closed:summarize("window-closed"),review:summarize("manual-review"),verified:summarize("verified")}})()`);
      assert(state.documentWidth <= width, `No page overflow at ${width}px`);
      const pickupRenewal = await client.evaluate(`(() => {
        const card = document.querySelector('[data-fixture="pickup-renewal"]');
        const link = card.querySelector('[data-testid="verification-pickup-attention-link"]');
        return { copy: card.innerText, href: link?.getAttribute('href'), fits: card.scrollWidth <= card.clientWidth };
      })()`);
      assert.match(pickupRenewal.copy, /Check before pickup[\s\S]*does not cover the current pickup time/i);
      assert.equal(pickupRenewal.href, "/account/verification/pickup-renewal");
      assert.equal(pickupRenewal.fits, true, `Pickup renewal guidance fits at ${width}px`);
      const approvalRenewal = await client.evaluate(`(() => {
        const card = document.querySelector('[data-fixture="approval-renewal"]');
        const closed = document.querySelector('[data-fixture="approval-renewal-closed"]');
        const link = card.querySelector('a');
        return { copy: card.innerText, href: link?.getAttribute('href'), label: link?.textContent,
          existingChecks: !!card.querySelector('[aria-label="Current document checks"]'),
          closedHasLink: !!closed.querySelector('a'), closedText: closed.innerText };
      })()`);
      assert.match(approvalRenewal.copy, /Renew your verification[\s\S]*Your verification expired/i);
      assert.equal(approvalRenewal.label.trim(), "Open verification");
      assert.equal(approvalRenewal.href, "/account/verification/approval-renewal");
      assert.equal(approvalRenewal.existingChecks, false, "The previous approval's document results do not describe the new check");
      assert.equal(approvalRenewal.closedHasLink, false);
      assert.match(approvalRenewal.closedText, /Online verification is closed/);
      const freshCheck = await client.evaluate(`(() => {
        const card = document.querySelector('[data-fixture="fresh-check"]');
        const link = card.querySelector('a');
        return { copy: card.innerText, href: link?.getAttribute('href'),
          checks: !!card.querySelector('[aria-label="Current document checks"]') };
      })()`);
      assert.match(freshCheck.copy,/Complete a new verification check[\s\S]*The team has requested a new check/i);
      assert.equal(freshCheck.href,"/account/verification/fresh-check");
      assert.equal(freshCheck.checks,false);
      const checking = await client.evaluate(`(() => {
        const card = document.querySelector('[data-testid="verification-result-checking-card"]');
        const art = card.querySelector('[data-testid="verification-checking-artwork"]');
        const heading = card.querySelector('h4')?.getBoundingClientRect();
        const action = card.querySelector('a');
        return { copy: card.innerText, overlap: art.getBoundingClientRect().left < heading.right - 1,
          artHidden: art.getAttribute('aria-hidden'), tall: action.getBoundingClientRect().height >= 44,
          href: action.getAttribute('href'), links: card.querySelectorAll('a,button').length };
      })()`);
      assert.match(checking.copy, /checking your latest result/i);
      assert.match(checking.copy, /In progress/);
      assert(!checking.overlap && checking.tall && checking.artHidden === "true", `The checking artwork fits without crowding the copy at ${width}px`);
      assert.equal(checking.href, "/account/verification/checking-result");
      assert.equal(checking.links, 1, "The checking card offers one view-status action");

      const restart = await client.evaluate(`(() => {
        const card = document.querySelector('[data-fixture="expired-session"]');
        const abandoned = document.querySelector('[data-fixture="abandoned-session"]');
        const closed = document.querySelector('[data-fixture="expired-cutoff"]');
        const summarize = node => {
          const primary = node.querySelector('a');
          return {
            heading: node.querySelector('h4')?.textContent,
            text: node.innerText,
            checks: node.querySelectorAll('[data-testid="chat-verification-checks"]').length,
            link: primary?.innerText,
            href: primary?.getAttribute('href'),
            primaryHeight: primary?.getBoundingClientRect().height,
            copyBeforeAction: node.querySelector('[class*="description"]').getBoundingClientRect().bottom <= primary?.getBoundingClientRect().top,
            fits: node.scrollWidth <= node.clientWidth,
          };
        };
        return { expired: summarize(card), abandoned: summarize(abandoned), closedLinks: closed.querySelectorAll('a').length };
      })()`);
      assert.equal(restart.expired.heading, "Verification link expired");
      assert.equal(restart.expired.href, "/account/verification/expired-session");
      assert.equal(restart.abandoned.heading, "Verification wasn’t completed");
      assert.equal(restart.abandoned.href, "/account/verification/abandoned-session");
      for (const card of [restart.expired, restart.abandoned]) {
        assert.match(card.text, /photo ID and proof of address/i);
        assert.match(card.link, /Restart verification/);
        assert.equal(card.checks, 0, "A fresh verification attempt must not display check statuses from the previous session");
        assert(card.fits && card.copyBeforeAction && card.primaryHeight >= 44, `Restart guidance and its main touch target fit at ${width}px`);
      }
      assert.equal(restart.closedLinks, 0, "Expired paid rentals past their cutoff cannot restart online");
      assert.equal(await client.evaluate(`document.querySelector('[data-fixture="load-failure"] h4')?.innerText`), "Verification page didn’t open");
      assert.equal(await client.evaluate(`document.querySelector('[data-fixture="load-failure"] [data-testid="verification-open-retry"]')?.getAttribute("href")`), "/account/verification/load-failure");
      for (const id of ["blank-page", "crashed-page"]) {
        assert.equal(await client.evaluate(`document.querySelector('[data-fixture="${id}"] [data-testid="verification-open-retry"]')?.getAttribute("href")`), `/account/verification/${id}`);
        assert.match(await client.evaluate(`document.querySelector('[data-fixture="${id}"]').innerText`), /(?:ask|message) the team/i);
      }
      assert.equal(state.open.title, "Verification page didn’t open");
      assert.match(state.open.description, /open the secure check again/i);
      assert.equal(state.open.links[0].text.replace("↗", "").trim(), "Open verification again");
      assert.equal(state.open.links[0].href, "/account/verification/open-failure");
      assert(state.open.buttons.some(text => /message the team/i.test(text)));
      assert.equal(state.address.title, "Verification status");
      assert.match(state.address.reason, /too old or has expired/i);
      assert(await client.evaluate(`(() => {
        const card = document.querySelector('[data-fixture="replace-address"]');
        const requested = card.querySelector('[data-check="requires_input"]');
        const passed = card.querySelector('li[data-check="approved"]');
        const nextStep = card.querySelector('[data-testid="verification-resubmit-link"]');
        const checks = card.querySelector('[data-testid="chat-verification-checks"]');
        const title = card.querySelector('h4');
        const reason = card.querySelector('[data-testid="verification-recovery-reason"]');
        const artwork = card.querySelector('[data-testid="verification-centered-artwork"]');
        return !!artwork && artwork.getBoundingClientRect().bottom <= title.getBoundingClientRect().top &&
          title.getBoundingClientRect().bottom <= passed.getBoundingClientRect().top &&
          requested.getBoundingClientRect().bottom <= reason.getBoundingClientRect().top &&
          reason.getBoundingClientRect().bottom <= nextStep.getBoundingClientRect().top &&
          title.textContent === 'Verification status' &&
          passed.getBoundingClientRect().top < requested.getBoundingClientRect().top &&
          requested.getBoundingClientRect().bottom < nextStep.getBoundingClientRect().top &&
          [...checks.querySelectorAll('li')].map(row => row.children[1].textContent).join('|') === 'Photo ID|Selfie & face match|Proof of address' &&
          card.querySelectorAll('[data-testid="chat-verification-checks"]').length === 1;
      })()`), "Document states appear in the same order as the reference above the replacement action");

      assert.match(state.address.links[0].text, /Replace proof of address/i);
      assert.equal(state.address.links[0].href, "/account/verification/replace-address");
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      assert.equal(await client.evaluate(`(()=>{const link=document.querySelector('[data-fixture="replace-address"] [data-testid="verification-resubmit-link"]');link.focus();const visible=document.activeElement===link&&link.matches(":focus-visible")&&getComputedStyle(link).outlineStyle!=="none";link.blur();return visible})()`), true, "the resubmission link has a visible keyboard focus state");
      assert.match(state.address.text, /Photo ID\s+Passed/);
      assert.match(state.address.text, /Selfie & face match\s+Passed/);
      assert.match(state.address.text, /Proof of address\s+Upload needed/);
      assert.equal(state.address.overflow, false);
      assert.match(state.id.links[0].text, /Replace photo ID/i);
      assert.equal(state.id.links[0].href, "/account/verification/replace-id");
      assert.match(state.retry.links[0].text, /Try verification again/i);
      assert.equal(state.retry.links[0].href, "/account/verification/retry-allowed");
      assert.equal(state.blocked.links.length, 0, "Didit no-retry decisions must not show a retry link");
      assert(state.blocked.buttons.some(text => /ask the team/i.test(text)));
      const staleOpenErrorActions = await client.evaluate(`['retry-blocked-open-error','manual-review-open-error'].map(id=>[...document.querySelector('[data-fixture="'+id+'"]').querySelectorAll('footer a')].map(link=>link.textContent))`);
      assert.deepEqual(staleOpenErrorActions, [[], []], "an earlier load error cannot reopen a provider-blocked or reviewing verification");
      assert.equal(state.closed.links.length, 0, "a closed rental window must not expose verification");
      assert.match(state.closed.buttons[0], /Message the team/i);
      const closedRetry = await client.evaluate(`(()=>{const card=document.querySelector('[data-fixture="retry-window-closed"]');return {heading:card.querySelector('h4')?.textContent, links:card.querySelectorAll('a').length, buttons:[...card.querySelectorAll('button')].map(button=>button.textContent)}})()`);
      assert.deepEqual(closedRetry, {heading:"Window passed",links:0,buttons:["Message the team"]}, "a rejected rental cannot offer another attempt after its deadline");
      assert.equal(state.review.links.length, 0, "provider review cannot send a renter into a new verification");
      assert.deepEqual(state.review.buttons, ["Ask the team"], "A renter can get help during review without needing another verification attempt");
      await client.evaluate(`document.querySelector('[data-fixture="manual-review"] [data-testid="verification-review-help"]').click()`);
      assert.equal(await client.evaluate('window.__replyCount'), 1, 'The review help control opens the conversation reply callback once');
      assert(await client.evaluate(`document.querySelector('[data-fixture="manual-review"] [data-testid="verification-review-help"]').getBoundingClientRect().height >= 44`));
      assert.match(state.review.title, /Verification under review/i, "a pending review is never presented as approved and does not assume who will decide it");
      assert.match(state.review.badge, /In review/i, "pending review is clearly identified");
      assert.doesNotMatch(state.review.badge, /approved|passed/i, "pending provider review has no approval badge");
      assert.match(state.verified.title, /You’re verified/i);
      assert.match(state.verified.description, /Valid for 90 days from approval.*valid at pickup/i);
      assert.match(state.verified.timeline, /Verify again by/i);
      assert.equal(state.verified.overflow, false);
      const approval = await client.evaluate(`(() => {
        const card = id => document.querySelector('[data-fixture="'+id+'"]');
        const badge = id => card(id).querySelector('[data-testid="verification-approval-badge"]');
        const active = badge('verified');
        const dates = [...card('verified').querySelectorAll('time')].map(time=>Date.parse(time.dateTime));
        return { label:active.textContent.trim(), badgeFits:active.getBoundingClientRect().right <= card('verified').getBoundingClientRect().right,
          window:dates[1]-dates[0], invalid:['past','future','invalid','no-dates'].map(id=>[!!badge('verified-'+id),card('verified-'+id).querySelectorAll('time').length]),
          pending:card('verified-pending-booking').innerText };
      })()`);
      assert.equal(approval.label, "Approved");
      assert.equal(approval.badgeFits, true);
      assert.equal(approval.window, 90 * 86400000);
      assert.deepEqual(approval.invalid, [[false,0],[false,0],[false,0],[false,0]], "Only current, supported validity evidence gets a green badge and dates");
      assert.match(approval.pending, /Booking confirmation is still pending/);
      for (const id of ["checking-result", "open-failure", "replace-address", "expired-session", "abandoned-session", "manual-review", "approval-renewal", "verified"]) {
        await client.evaluate(`document.querySelectorAll(".fixture").forEach(node=>node.style.display=node.dataset.fixture===${h(id)}?"block":"none")`);
        await client.evaluate('window.scrollTo(0,0)');
        fs.writeFileSync(`/tmp/dbc-didit-recovery-${id}-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
      console.log(`PASS Didit renter recovery card ${width}px: safe failure, document-specific next step, retry and cutoff gates`);
    }
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); try { process.kill(-chrome.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; } await done; }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
