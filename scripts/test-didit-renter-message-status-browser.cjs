const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const verificationCss = fs.readFileSync(path.join(root, 'src/components/rentals/RentalVerificationMessageCard.module.css'), 'utf8');
const verificationClasses = [...new Set([...verificationCss.matchAll(/\.([A-Za-z_][\w-]*)/g)].map(match => match[1]))];
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const bundle = await esbuild.build({
    stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{RentalVerificationMessageCard}from'./src/components/rentals/RentalVerificationMessageCard';const now=Date.now();const cases=[{id:'processing-input',status:'processing',checks:{identity:'approved',selfie:'approved',address:'requires_input'},detail:'Didit needs an update to your proof of address.'},{id:'processing-rejected',status:'processing',checks:{identity:'rejected',selfie:'approved',address:'approved'},detail:'Didit could not approve your photo ID.'},{id:'processing-provider-check',status:'processing',checks:{identity:'approved',selfie:'approved',address:'review'},detail:'Didit is checking your proof of address.'},{id:'manual-review',status:'manual_review',checks:{identity:'approved',selfie:'approved',address:'review'},detail:'Didit has referred your proof of address for review.'},{id:'manual-review-no-detail',status:'manual_review',checks:{identity:'approved',selfie:'approved',address:'review'}},{id:'requires-input',status:'requires_input',checks:{identity:'approved',selfie:'approved',address:'requires_input'},detail:'Upload a recent proof of address.'},{id:'approved',status:'verified',checks:{identity:'approved',selfie:'approved',address:'approved'},detail:'Your verification has passed.',approval:{approvedAt:now-86400000,expiresAt:now+89*86400000}}];createRoot(document.getElementById('root')).render(<main>{cases.map(item=><div key={item.id} data-fixture={item.id}><RentalVerificationMessageCard bookingId={item.id} status={item.status} windowClosed={false} pickupAttention={false} checks={item.checks} detail={item.detail} approval={item.approval} onReply={()=>{window.__reviewReplies=(window.__reviewReplies??0)+1}}/></div>)}</main>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'css-module-fixture', setup(build) {
      build.onResolve({ filter: /RentalVerificationMessageCard\.module\.css$/ }, args => ({ path: path.resolve(args.resolveDir, args.path), namespace: 'css-module-fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'css-module-fixture' }, () => ({ contents: `export default ${JSON.stringify(Object.fromEntries(verificationClasses.map(name => [name, name])))}`, loader: 'js' }));
    }}],
  });
  const globalCss = await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8'), { from: path.join(root, 'src/app/globals.css') });
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) { response.setHeader('content-type', 'font/woff2'); return response.end(fs.readFileSync(path.join(root, 'public', request.url))); }
    if (request.url === '/style.css') { response.setHeader('content-type', 'text/css'); return response.end(fs.readFileSync(path.join(root, 'src/app/fonts.css'), 'utf8') + '\n' + globalCss.css + '\n' + verificationCss + '\nbody{font-family:Inter,"Inter Fallback",Arial,sans-serif}'); }
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#101112;color:#f8f6f1"><div id="root"></div><script src="/bundle.js"></script>');
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-didit-message-status-'));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome' })).chrome;
  let client;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd('Page.enable');
    for (const width of [320, 390, 768, 1280, 1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride', { width, height: 1100, deviceScaleFactor: 1, mobile: width <= 430 });
      await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-fixture="processing-input"] [data-testid="verification-processing-card"]')`); attempt++) await wait(50);
      const state = await client.evaluate(`(()=>{const card=id=>document.querySelector('[data-fixture="'+id+'"] [data-testid^="verification-"]');const input=card('processing-input'),failed=card('processing-rejected'),provider=card('processing-provider-check'),manual=card('manual-review'),resubmit=card('requires-input'),approved=card('approved');return {width:document.documentElement.scrollWidth,input:{title:input.querySelector('h4')?.textContent,description:input.querySelector('[class*="description"]')?.textContent,action:input.querySelector('a')?.textContent,href:input.querySelector('a')?.getAttribute('href'),row:input.querySelector('[data-check="requires_input"] strong')?.textContent,glyph:input.querySelector('[data-testid=verification-hero] [data-testid=chat-aperture-orbit]')?.getBoundingClientRect().width},failed:{title:failed.querySelector('h4')?.textContent,description:failed.querySelector('[class*="description"]')?.textContent},provider:{title:provider.querySelector('h4')?.textContent,badge:provider.querySelector('[class*="badge"]')?.textContent,row:provider.querySelector('[data-check="review"] strong')?.textContent,hasTeamReview:provider.innerText.includes('Team review')},manual:{title:manual.querySelector('h4')?.textContent,badge:manual.querySelector('[class*="badge"]')?.textContent,uploadLink:!!manual.querySelector('a'),hasSupport:!!manual.querySelector('button[data-testid=verification-review-help]')},resubmit:{action:resubmit.querySelector('a')?.textContent},approved:{text:approved.innerText,timeline:approved.querySelector('[aria-label="Verification validity"]')?.innerText}}})()`);
      assert(state.width <= width, `No horizontal overflow at ${width}px: ${JSON.stringify(state)}`);
      assert.match(state.input.title, /proof of address needs attention/i);
      assert.match(state.input.description, /didit needs an update to your proof of address/i);
      assert.match(state.input.action, /review next step/i);
      assert.equal(state.input.href, '/account/verification/processing-input');
      assert.match(state.input.row, /upload needed/i);
      const art = await client.evaluate(`(()=>{const mark=document.querySelector('[data-fixture="processing-input"] [data-testid="verification-centered-artwork"]'),orbit=mark?.querySelector('[data-testid="chat-aperture-orbit"]');return {width:mark?.getBoundingClientRect().width,orbit:!!orbit,art:!!mark?.querySelector('[data-testid="chat-aperture-blades"]')}})()`);
      assert(art.width >= 40 && art.width <= width && art.orbit && art.art, `The animated verification aperture fits the tile at ${width}px: ${JSON.stringify(art)}`);
      assert.match(state.failed.description, /didit could not approve your photo id/i);
      assert.match(state.failed.title, /photo id needs attention/i);
      assert.match(state.provider.title, /didit is checking a document/i);
      assert.match(state.provider.badge, /awaiting result/i);
      assert.match(state.provider.row, /awaiting result/i);
      const visualState = `(()=>{const card=document.querySelector('[data-fixture="processing-provider-check"] section'),head=card.querySelector('header'),scanner=card.querySelector('[data-testid="verification-document-scanner"]'),action=card.querySelector('footer a'),badge=card.querySelector('[role="status"]');return {scanner:scanner?.getBoundingClientRect().toJSON(),head:head?.getBoundingClientRect().toJSON(),action:action?.getBoundingClientRect().toJSON(),orbit:scanner?.querySelector('[data-testid="chat-aperture-orbit"]')?.getBoundingClientRect().width,approvedRows:card.querySelectorAll('[data-check="approved"]').length,badge:badge?.textContent,animation:scanner&&getComputedStyle(scanner,'::after').animationName,href:action?.getAttribute('href')}})()`;
      const checking = await client.evaluate(visualState);
      assert(checking.scanner?.height >= 90 && checking.orbit >= 90 && checking.head.bottom <= checking.scanner.top && checking.scanner.bottom <= checking.action.top, `The document scanner follows status and precedes the action at ${width}px`);
      assert.equal(checking.badge,'Awaiting result');
      assert.equal(checking.approvedRows,0,'The replacement receipt does not repeat completed checks');
      assert.equal(checking.href,'/account/verification/processing-provider-check');
      assert.equal(checking.animation,'scan-light');
      if(width===320||width===1280){
        await client.evaluate(`document.querySelector('[data-fixture="processing-provider-check"]').scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-document-verification-scanner-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        assert.equal((await client.evaluate(visualState)).animation,'none','Reduced motion disables the scanning light');
        await client.cmd('Emulation.setEmulatedMedia',{features:[]});
      }
      assert.equal(state.provider.hasTeamReview, false, 'a document-level review flag during session processing does not claim team review');
      assert.match(state.manual.title, /verification under review/i);
      assert.match(state.manual.badge, /in review/i);
      assert.equal(state.manual.uploadLink, false, 'provider In Review remains gated from renter resubmission actions');
      assert.equal(state.manual.hasSupport, true, 'provider review still lets the renter ask for help');
      const manualActions = await client.evaluate(`(() => {
        const real = document.querySelector('[data-fixture="manual-review"] [data-testid="verification-update-details"]');
        const empty = document.querySelector('[data-fixture="manual-review-no-detail"] [data-testid="verification-update-details"]');
        const help = document.querySelector('[data-fixture="manual-review-no-detail"] [data-testid="verification-review-help"]');
        real?.querySelector('summary').click();
        help.click();
        return { hasEmptyAction: !!empty, expanded: real.open && real.innerText.includes('Didit has referred'), targetHeight: real.querySelector('summary').getBoundingClientRect().height, helpClicks: window.__reviewReplies ?? 0 };
      })()`);
      assert.deepEqual(manualActions, { hasEmptyAction: false, expanded: true, targetHeight: 44, helpClicks: 1 }, `Manual review reveals real updates and keeps its working support action at ${width}px`);
      if (width === 320 || width === 768) {
        await client.evaluate(`document.querySelector('[data-fixture="manual-review"]').scrollIntoView({ block: 'center', behavior: 'instant' })`);
        fs.writeFileSync(`/tmp/dbc-chat-manual-review-actions-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      }
      assert.match(state.resubmit.action, /replace proof of address/i, 'an actual provider input request retains its upload path');
      assert.match(state.approved.text, /valid for 90 days from approval.*valid at pickup/i);
      assert.match(state.approved.timeline, /Verify again by/);
      if (width === 320 || width === 1280) {
        await client.evaluate(`document.querySelector('[data-fixture="approved"] [data-testid^="verification-"]').scrollIntoView({block:'center'})`);
        fs.writeFileSync(`/tmp/dbc-didit-renter-approved-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      }
      fs.writeFileSync(`/tmp/dbc-didit-renter-message-status-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      console.log(`PASS renter Didit message status fixture ${width}px: document guidance, upload action and In Review gate`);
    }
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); try { process.kill(-chrome.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; } await done; }
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
