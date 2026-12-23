const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);

async function main() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-cancellation-explainer-"));
  const entry = path.join(directory, "fixture.tsx");
  fs.writeFileSync(entry, `import React from "react";import{createRoot}from"react-dom/client";import{CancellationExplainerPage}from${JSON.stringify(path.join(root,"src/components/legal/CancellationExplainerPage.tsx"))};import{CancellationProtection}from${JSON.stringify(path.join(root,"src/components/cart/CancellationProtection.tsx"))};const root=createRoot(document.getElementById("root")!);const current={title:"Cancellation & Refund Policy",updated:"December 2026",sections:[{h:"Your cancellation",p:"For a rental accepted under this version, cancelling seven or more London calendar days before the earliest equipment start gives you a choice: a full refund of the remaining eligible rental payment to its original payment method, or 100% of that remaining rental value as account credit valid for 365 days."},{h:"Free cancellation protection",p:"If DB cancels before pickup because equipment is unexpectedly unavailable, every renter can receive a full refund of the remaining eligible rental payment to the original payment method."}]};const old={...current,sections:[{h:"Your cancellation",p:"Historical accepted terms remain unchanged."}]};window.renderPage=(historical=false)=>root.render(<CancellationExplainerPage doc={historical?old:current} version={historical?"2026-11-v20":"2026-12-v35"} showQuickGuide={!historical}/>);window.renderDialog=()=>root.render(<CancellationProtection showV16RenterPolicy version="2026-10-v16"/>);window.renderPage();`);
  fs.appendFileSync(entry, `\nimport{CancellationPolicyQuickGuide}from${JSON.stringify(path.join(root,"src/components/CancellationPolicyQuickGuide.tsx"))};window.renderPanel=()=>root.render(<CancellationPolicyQuickGuide version="2026-12-v36"/>);`);
  await require("esbuild").build({
    absWorkingDir: root,
    nodePaths: [path.join(root, "node_modules")],
    entryPoints: [entry],
    outfile: path.join(directory, "fixture.js"),
    bundle: true,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    tsconfig: path.join(root, "tsconfig.json"),
    plugins: [{ name: "local-link", setup(build) {
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: "link", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({ loader: "jsx", resolveDir: root, contents: `import React from "react";export default function Link({children,...props}){return <a {...props}>{children}</a>}` }));
    } }],
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const globalCss = await require("postcss")([require("@tailwindcss/postcss")({ base: root })])
    .process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const fontCss = fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8");
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) {
      const file = path.join(root, "public", request.url);
      if (!fs.existsSync(file)) { response.writeHead(404); return response.end(); }
      response.setHeader("Content-Type", "font/woff2");
      return response.end(fs.readFileSync(file));
    }
    if (request.url === "/fixture.js") {
      response.setHeader("Content-Type", "application/javascript");
      return response.end(fs.readFileSync(path.join(directory, "fixture.js")));
    }
    if (request.url === "/fixture.css") {
      response.setHeader("Content-Type", "text/css");
      return response.end(`${fontCss}\n${globalCss.css}\n${fs.readFileSync(path.join(directory, "fixture.css"), "utf8")}\nbody{margin:0;background:#08080a;color:#fff}`);
    }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><html class="inter_c15e96cb-module__0bjUvq__variable space_grotesk_ae996ff-module__aaa-HW__variable"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-cancellation-explainer-chrome-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = global.__dbcLaunch0.port; }
      catch { await wait(100); }
    }
    assert(port, "Temporary Chromium starts for the cancellation explainer visual test");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    for (const [width, height] of [[320, 800], [390, 844], [768, 900], [1024, 900], [1280, 900], [1440, 1000]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('#full-policy-wording')`); attempt++) await wait(40);
      const fonts = await browser.evaluate(`document.fonts.ready.then(() => ({display:getComputedStyle(document.querySelector('h1')).fontFamily,body:getComputedStyle(document.body).fontFamily,grotesk:[...document.fonts].some(face=>face.family==='Space Grotesk'&&face.status==='loaded'),inter:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded')}))`);
      assert.match(fonts.display, /Inter/);
      assert.match(fonts.body, /Inter/);
      assert(fonts.grotesk && fonts.inter, `The site’s fonts load before capturing ${width}px`);
      const layout = await browser.evaluate(`(() => {
        const main = document.querySelector('main');
        const title = main?.querySelector('h1');
        const details = main?.querySelector('aside[aria-label="Policy version details"]');
        const disclosure = main?.querySelector('[data-testid="full-policy-disclosure"]');
        const disclosureInitiallyOpen = disclosure?.open ?? null;
        if (disclosure) disclosure.open = true;
        const cards = [...main.querySelectorAll('article')];
        const nav = main.querySelector('nav');
        const anchors = [...main.querySelectorAll('nav a')];
        const guide = main.querySelector('.cancel-policy-quick-guide');
        const stageList = guide?.querySelector(':scope [data-policy-summary-layout] > ol');
        const company = main.querySelector('[data-policy-company]');
        const rect = node => { if (!node) return null; const r = node.getBoundingClientRect(); return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}; };
        const result = {
          title: title?.textContent.trim(), version: details?.innerText,
          sections: cards.map(card => ({heading:card.querySelector('h3')?.textContent,copy:card.querySelector('p')?.textContent,rect:rect(card)})),
          anchorCount: anchors.length, anchorRects: anchors.map(rect),
          nav: nav ? {client:nav.clientWidth,scroll:nav.scrollWidth} : null,
          guide: !!guide,
          stageColumns: stageList ? getComputedStyle(stageList).gridTemplateColumns.split(' ').length : 0,
          timelineMarkerText: [...(guide?.querySelectorAll('.cancel-policy-timeline-marker') ?? [])].map(marker => marker.textContent.trim()),
          timelineMarkerFit: [...(guide?.querySelectorAll('.cancel-policy-timeline-marker') ?? [])].filter(marker => marker.getClientRects().length).map(marker => {
            const range = new Range();
            range.selectNodeContents(marker);
            const glyph = rect(range);
            const circle = rect(marker);
            return glyph.y >= circle.y && glyph.bottom <= circle.bottom && glyph.x >= circle.x && glyph.right <= circle.right;
          }),
          stageRects: [...(stageList?.children ?? [])].map(rect),
          stageParts: [...(stageList?.children ?? [])].map(card => ({
            card: rect(card),
            glyph: rect(card.querySelector('.cancellation-stage-glyph')),
            choice: rect(card.querySelector('.cancellation-stage-choice')),
            window: rect(card.querySelector('[data-testid="cancellation-stage-window-label"]')),
            range: rect(card.querySelector('[data-testid="cancellation-stage-range"]')),
            timing: rect(card.querySelector('[data-testid="cancellation-stage-timing"]')),
            meter: rect(card.querySelector('[data-testid="cancellation-stage-amount"]')),
            outcome: rect(card.querySelector('[data-testid="cancellation-stage-outcome"]')),
          })),
          stageIcons: main.querySelectorAll('[data-testid="cancellation-stage-icon"]').length,
          editorialProgressBars: guide?.querySelectorAll('[role="progressbar"]').length ?? 0,
          editorialProgressValues: [...(guide?.querySelectorAll('[role="progressbar"]') ?? [])].map(bar => Number(bar.getAttribute('aria-valuenow'))),
          zeroProgressMarker: (() => { const bar = guide?.querySelector('[role="progressbar"][data-progress-state="zero"]'); return bar ? { value:Number(bar.getAttribute('aria-valuenow')), width:rect(bar).width, track:getComputedStyle(bar).backgroundImage, marker:getComputedStyle(bar,"::before").content } : null; })(),
          editorialMeterRects: [...(guide?.querySelectorAll('[data-testid="cancellation-stage-amount"]') ?? [])].map(rect),
          stageRanges: [...main.querySelectorAll('[data-testid="cancellation-stage-range"]')].map(node => node.textContent.trim()),
          stageRangeLabels: [...main.querySelectorAll('[data-testid="cancellation-stage-range"]')].map(node => node.getAttribute('aria-label') || node.textContent.trim()),
          stageWindows: [...main.querySelectorAll('[data-testid="cancellation-stage-window-label"]')].map(node => node.textContent.trim()),
          returnChoices: [...(guide?.querySelectorAll('.cancellation-return-choice') ?? [])].map(node => [...node.children].map(child => child.textContent.trim())),
          company: company ? rect(company) : null,
          companyGlyph: company?.querySelector('.company-policy-glyph') ? rect(company.querySelector('.company-policy-glyph')) : null,
          companyCopy: company?.querySelector('.company-policy-copy') ? rect(company.querySelector('.company-policy-copy')) : null,
          companyTitle: company?.querySelector('.company-policy-copy h3') ? rect(company.querySelector('.company-policy-copy h3')) : null,
          companyMeter: company?.querySelector('[data-testid="company-cancellation-meter"]') ? rect(company.querySelector('[data-testid="company-cancellation-meter"]')) : null,
          companyMeterLabel: company?.querySelector('.company-cancellation-meter-label') ? rect(company.querySelector('.company-cancellation-meter-label')) : null,
          companyProgress: company?.querySelector('.company-cancellation-meter [role="progressbar"]') ? rect(company.querySelector('.company-cancellation-meter [role="progressbar"]')) : null,
          companyGrid: company ? getComputedStyle(company).gridTemplateColumns : null,
          companyMeterGrid: company ? getComputedStyle(company.querySelector('[data-testid="company-cancellation-meter"]')).gridColumn : null,
          companyMeterMin: company ? getComputedStyle(company.querySelector('[data-testid="company-cancellation-meter"]')).minWidth : null,
          companyOutcome: company?.querySelector('[data-testid="company-cancellation-outcome"]') ? rect(company.querySelector('[data-testid="company-cancellation-outcome"]')) : null,
          companyOutcomeText: company?.querySelector('[data-testid="company-cancellation-outcome"]')?.textContent.trim(),
          scrollWidth: document.documentElement.scrollWidth, viewport: innerWidth,
          hero: rect(title?.closest('header')), titleRect: rect(title), detailsRect: rect(details),
          disclosureInitiallyOpen, fullText: main?.innerText,
        };
        if (disclosure && disclosureInitiallyOpen === false) disclosure.open = false;
        return result;
      })()`);
      assert.equal(layout.title, "If plans change", `The cancellation summary uses the approved heading at ${width}px`);
      assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="full-policy-disclosure"] summary').length`),1,`The full terms remain available below the summary at ${width}px`);
      assert.equal(layout.sections.length, 2, `All policy sections render in the explainer at ${width}px`);
      assert.equal(layout.anchorCount, 2, `Section navigation matches the source document at ${width}px`);
      assert(layout.anchorRects.every(anchor => anchor.x >= -1 && anchor.right <= width + 1), `Section links remain visible without sideways scrolling at ${width}px`);
      assert(!layout.nav || layout.nav.scroll <= layout.nav.client + 1, `Section navigation wraps instead of clipping at ${width}px`);
      assert(layout.guide, `Current agreements retain the shared policy guide at ${width}px`);
      assert.equal(layout.disclosureInitiallyOpen, false, `The full legal wording starts collapsed below the visual summary at ${width}px`);
      assert.equal(layout.stageIcons, 3, `Current v35 policy shows one custom glyph for each cancellation window at ${width}px`);
      assert.deepEqual(layout.timelineMarkerText, ["1", "2", "3"], `The desktop timeline numbers its three cancellation windows at ${width}px`);
      if (width >= 1024) assert.deepEqual(layout.timelineMarkerFit, [true, true, true], `Each timeline number fits inside its circle at ${width}px`);
      assert.equal(layout.editorialProgressBars, 4, `The summary shows return-value bars for all renter windows and the company-cancellation guarantee at ${width}px`);
      assert.deepEqual(layout.editorialProgressValues, [100, 100, 0, 100], `The bars match the renter outcomes and company guarantee at ${width}px`);
      assert(layout.zeroProgressMarker?.value === 0 && layout.zeroProgressMarker.width > 0 && layout.zeroProgressMarker.marker !== "none" && layout.zeroProgressMarker.track.includes("linear-gradient"), `The no-refund window has a visible zero marker and tinted track at ${width}px`);
      assert(layout.editorialMeterRects.every(meter => meter.width > 0 && meter.height > 0 && meter.x >= -1 && meter.right <= width + 1), `Return-value cards fit and stay visible at ${width}px`);
      assert.deepEqual(layout.stageWindows, ["Window 01", "Window 02", "Window 03"], `The window labels follow the approved visual hierarchy at ${width}px`);
      for (const [index, stage] of layout.stageParts.entries()) {
        const parts = [stage.glyph, stage.window, stage.range, stage.timing, stage.meter, stage.outcome];
        assert(parts.every(part => part && part.x >= stage.card.x - 1 && part.right <= stage.card.right + 1), `Window ${index + 1} content stays inside its card at ${width}px`);
        for (let partIndex = 0; partIndex < parts.length; partIndex++) for (let otherIndex = partIndex + 1; otherIndex < parts.length; otherIndex++) {
          const a = parts[partIndex], b = parts[otherIndex];
          const overlaps = Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1;
          assert(!overlaps, `Window ${index + 1} content does not overlap at ${width}px: ${JSON.stringify({a,b})}`);
        }
        for (let partIndex = 1; partIndex < parts.length - 1; partIndex++) assert(parts[partIndex].bottom <= parts[partIndex + 1].y + 1, `Window ${index + 1} content keeps vertical order without overlap at ${width}px: ${JSON.stringify(parts)}`);
        if (width < 640) {
          assert(stage.glyph.right + 8 <= stage.choice.x && Math.abs(stage.glyph.y - stage.choice.y) < 20 && stage.glyph.bottom <= stage.window.y + 1, `Window ${index + 1} places the glyph and choice above the time heading at ${width}px: ${JSON.stringify(stage)}`);
          assert(stage.timing.y - stage.range.bottom <= 14, `Window ${index + 1} keeps its timing note close to the title at ${width}px`);
          assert(stage.card.height <= 340, `Window ${index + 1} fits comfortably on a phone at ${width}px: ${stage.card.height}px`);
        }
      }
      assert.deepEqual(layout.stageRanges, ["7+ days before the first item starts", "More than 48 hours before pickup", "48 hours or less before pickup"], `Each window leads with its time range at ${width}px`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-policy-summary-layout="current"] ol > li [data-testid="cancellation-stage-outcome"]').innerText.replace(/\\s+/g,' ').trim()`), "Full refund or 100% account credit", `The first window communicates the refund/credit choice once at ${width}px`);
      assert.match(layout.stageRangeLabels[0], /^7\+ days/);
      assert.match(layout.stageRangeLabels[1], /More than 48 hours/);
      assert.match(layout.stageRangeLabels[2], /48 hours or less/);
      assert(layout.fullText.toLowerCase().includes("if db cinema cancels") && layout.fullText.toLowerCase().includes("130% account credit"), `Current v35 terms include the company-cancellation outcome at ${width}px`);
      assert(layout.companyGlyph && layout.companyGlyph.x >= -1 && layout.companyGlyph.right <= width + 1, `The company-cancellation mark fits at ${width}px`);
      assert(layout.companyMeter && layout.companyOutcome && layout.companyOutcomeText === "Full refund or 130% account credit", `The company-cancellation strip shows its 100% return bar and 130% credit option at ${width}px`);
      assert(layout.companyMeterLabel && layout.companyProgress && layout.companyMeterLabel.bottom + 4 <= layout.companyProgress.y, `The company return label has clear space before its progress bar at ${width}px: ${JSON.stringify({label:layout.companyMeterLabel,progress:layout.companyProgress,meter:layout.companyMeter})}`);
      const companyParts = [layout.companyGlyph, layout.companyTitle, layout.companyMeter, layout.companyOutcome].filter(Boolean);
      for (let first = 0; first < companyParts.length; first++) for (let second = first + 1; second < companyParts.length; second++) {
        const a = companyParts[first], b = companyParts[second];
        const overlaps = Math.min(a.right, b.right) - Math.max(a.x, b.x) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 1;
        assert(!overlaps, `Company cancellation content does not overlap at ${width}px: ${JSON.stringify({a,b})}`);
      }
      assert(layout.companyMeter.x >= -1 && layout.companyMeter.right <= width + 1 && layout.companyOutcome.x >= -1 && layout.companyOutcome.right <= width + 1, `Company-cancellation controls stay within the page at ${width}px: ${JSON.stringify({meter:layout.companyMeter,outcome:layout.companyOutcome,company:layout.company,viewport:width,grid:layout.companyGrid,meterGrid:layout.companyMeterGrid,meterMin:layout.companyMeterMin})}`);
      if (width >= 1024) {
        assert.equal(layout.stageColumns, 3, `Desktop uses three equal renter cancellation windows at ${width}px`);
        assert(layout.stageRects.length === 3 && layout.stageRects.every(card => card.width > 0 && card.x >= -1 && card.right <= width + 1), `All three renter windows fit in one row at ${width}px`);
        assert(layout.company && layout.company.y > Math.max(...layout.stageRects.map(card => card.bottom)), `The full-width company protection strip sits below all three windows at ${width}px`);
        const centers = [layout.companyGlyph, layout.companyCopy, layout.companyMeter, layout.companyOutcome].map(item => item.y + item.height / 2);
        assert(Math.max(...centers) - Math.min(...centers) < 24, `Company guarantee icon, label, meter and outcome align on one horizontal row at ${width}px: ${JSON.stringify(centers)}`);
      } else {
        assert(layout.stageColumns < 3, `Narrower layouts stack renter windows without squeezing them at ${width}px`);
        assert(layout.company && layout.company.y >= Math.max(...layout.editorialMeterRects.map(meter => meter.bottom)), `The company protection strip follows the renter windows at ${width}px`);
        if (width >= 768) {
          assert.equal(layout.stageColumns, 2, `Tablet pairs the first two renter windows and gives the final window its own full row at ${width}px`);
          assert(Math.abs(layout.stageRects[0].y - layout.stageRects[1].y) < 1 && layout.stageRects[2].y > layout.stageRects[0].bottom, `Tablet preserves the time order without crowding the final window: ${JSON.stringify(layout.stageRects)}`);
          assert(layout.stageRects[2].width > layout.stageRects[0].width, `The last timing window gets full-width room for its cutoff at ${width}px`);
        }
      }
      assert(layout.fullText.toLowerCase().includes("cancels before pickup"), "The company cancellation card states its pickup cutoff at " + width + "px");
      const typography = await browser.evaluate(`(() => {
        const guide = document.querySelector('.cancel-policy-quick-guide');
        const heading = guide.querySelector('#cancellation-quick-guide-title');
        const headingStyle = getComputedStyle(heading);
        const style = selector => { const computed = getComputedStyle(guide.querySelector(selector)); return {size:parseFloat(computed.fontSize),color:computed.color}; };
        return {
          headingHidden: headingStyle.position === 'absolute' && headingStyle.width === '1px' && headingStyle.height === '1px',
          headingVisible: headingStyle.display !== 'none' && headingStyle.visibility !== 'hidden',
          redundantSubtitle: !!guide.querySelector('[data-policy-heading] p:not(.policy-summary-eyebrow)'),
          timing: style('[data-testid="cancellation-stage-timing"]'),
          outcome: style('.cancellation-stage-summary-outcome'),
        };
      })()`);
      assert(typography.headingVisible && !typography.headingHidden && !typography.redundantSubtitle, `The editorial guide shows its single primary heading without duplicate hero copy at ${width}px: ${JSON.stringify(typography)}`);
      assert(typography.outcome.size > typography.timing.size, `Cancellation outcomes stay prominent over timing notes at ${width}px: ${JSON.stringify(typography)}`);
      assert.notEqual(typography.outcome.color, typography.timing.color, `Outcome and explanatory text retain their distinct colors at ${width}px`);
      assert(await browser.evaluate(`parseFloat(getComputedStyle(document.querySelector('.cancel-policy-quick-guide')).scrollMarginTop) >= 70`),`The guide clears the sticky header when scrolled into view at ${width}px`);
      assert(await browser.evaluate(`(()=>{const link=document.querySelector('[data-policy-heading] a[href="#full-policy-wording"]'),rect=link?.getBoundingClientRect();return rect?.height>=44&&rect.right<=innerWidth})()`),`Full terms are reachable from the overview at ${width}px`);
      assert(layout.scrollWidth <= layout.viewport, `No horizontal overflow at ${width}px: ${JSON.stringify(layout)}`);
      assert(layout.sections.every(section => section.rect.x >= -1 && section.rect.right <= width + 1), `Full-wording cards fit the viewport at ${width}px`);
      assert(layout.fullText.includes("seven or more London calendar days") && layout.fullText.includes("every renter can receive a full refund"), `The supplied legal wording is not rewritten at ${width}px`);
      const screenshot = `/tmp/dbc-cancellation-explainer-${width}.png`;
      const screenshotResult = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
      fs.writeFileSync(screenshot, Buffer.from(screenshotResult.data, "base64"));
      console.log(`PASS: ${width}px cancellation explainer; screenshot ${screenshot}`);
    }
    await browser.evaluate(`document.querySelector('[data-testid="full-policy-disclosure"] summary').click()`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="full-policy-disclosure"]').open`), true, "The full policy summary opens the complete wording");
    assert(await browser.evaluate(`document.querySelector('[data-testid="full-policy-disclosure"]').innerText.includes('seven or more London calendar days')`), "The opened disclosure preserves the accepted cancellation wording");
    await browser.evaluate(`document.querySelector('[data-testid="full-policy-disclosure"]').open=false;document.querySelector('[data-policy-heading] a[href="#full-policy-wording"]').click()`);
    const linked = await browser.evaluate(`({open:document.querySelector('[data-testid="full-policy-disclosure"]').open,focused:document.activeElement?.tagName,hash:location.hash})`);
    assert.deepEqual(linked,{open:true,focused:"SUMMARY",hash:"#full-policy-wording"});
    await browser.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?terms-deep-link=1#cancellation-policy-section-2`});
    for (let attempt=0;attempt<80&&!await browser.evaluate(`document.querySelector('[data-testid="full-policy-disclosure"]')?.open===true`);attempt++) await wait(40);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="full-policy-disclosure"]').open`),true,"Loading a policy section URL expands the full wording");
    await browser.evaluate("window.renderPage(true)");
    const historical = await browser.evaluate(`({guide:!!document.querySelector('.cancel-policy-quick-guide'),version:document.querySelector('aside')?.innerText,copy:document.querySelector('article p')?.textContent})`);
    assert.equal(historical.guide, false, "Historical terms do not inherit the current cancellation guide");
    assert(historical.version.includes("2026-11-v20") && historical.copy === "Historical accepted terms remain unchanged.", "Historical version metadata and wording remain intact");
    await browser.evaluate("window.renderDialog()");
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('[data-testid="cancellation-protection"]')`); attempt++) await wait(40);
    await browser.evaluate(`document.querySelector('[data-testid="cancellation-protection"]').click()`);
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('dialog[open] .cancel-policy-quick-guide')`); attempt++) await wait(40);
    for (const [width, height] of [[390, 844], [1440, 1000]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      const dialogStyles = await browser.evaluate(`(()=>{const dialog=document.querySelector('dialog[open]');const guide=dialog.querySelector('.cancel-policy-quick-guide');const style=selector=>parseFloat(getComputedStyle(guide.querySelector(selector)).fontSize);return{heading:style('#cancellation-quick-guide-title'),timing:style('[data-testid="cancellation-stage-timing"]'),outcome:style('[data-testid="cancellation-stage-outcome"] p'),header:getComputedStyle(guide.querySelector('header')).display,scrollWidth:dialog.scrollWidth,clientWidth:dialog.clientWidth};})()`);
      assert(dialogStyles.heading > dialogStyles.timing && dialogStyles.outcome > dialogStyles.timing, `Nested historical guide retains its type hierarchy at ${width}px: ${JSON.stringify(dialogStyles)}`);
      assert.equal(dialogStyles.header, "flex", "The nested guide retains its own header layout");
      assert(dialogStyles.scrollWidth <= dialogStyles.clientWidth + 1, `The dialog has no horizontal overflow at ${width}px`);
    }
    console.log("PASS: historical agreement keeps its own wording and does not display the current guide");
    await browser.evaluate("window.renderPanel()");
    for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('[data-policy-presentation="panel"] [data-testid="cancellation-stage-amount"]')`); attempt++) await wait(40);
    for (const width of [1024, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
      await wait(80);
      const markerFit = await browser.evaluate(`[...document.querySelectorAll('.cancel-policy-timeline-marker')].map(marker=>{
        const range=new Range();
        range.selectNodeContents(marker);
        const glyph=range.getBoundingClientRect(),circle=marker.getBoundingClientRect();
        return {number:marker.textContent.trim(),fits:glyph.top>=circle.top&&glyph.bottom<=circle.bottom&&glyph.left>=circle.left&&glyph.right<=circle.right};
      })`);
      assert.deepEqual(markerFit, ["1", "2", "3"].map(number=>({number,fits:true})), `The rental guide timeline numbers fit at ${width}px`);
      fs.writeFileSync(`/tmp/dbc-cancellation-guide-timeline-${width}.png`,Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      for (const part of ["range", "timing", "amount", "outcome"]) {
        const tops = await browser.evaluate(`[...document.querySelectorAll('[data-testid="cancellation-stage-${part}"]')].map(node=>node.getBoundingClientRect().top)`);
        assert.equal(tops.length, 3);
        assert(Math.max(...tops)-Math.min(...tops)<1, `Panel ${part} aligns across all three windows at ${width}px: ${tops}`);
      }
    }
  } finally {
    browser?.close();
    if (chrome.exitCode === null) {
      try { process.kill(-chrome.pid, "SIGTERM"); } catch { chrome.kill("SIGTERM"); }
      await Promise.race([new Promise(resolve => chrome.once("exit", resolve)), wait(2000)]);
    }
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
