const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const avatarSite = 'https://uploads.fixture.convex.site';
  const policySource = fs.readFileSync(path.join(root, 'shared/securityHeaders.cjs'), 'utf8');
  const workerPolicy = policySource.match(/"(worker-src [^"]+)"/)?.[1];
  assert(workerPolicy, 'production declares the policy for the phone-photo worker');
  const realHeic = fs.readFileSync(path.join(__dirname, 'fixtures', 'profile-photo.heic')).toString('base64');
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {AvatarUpload} from './src/components/account/AvatarUpload';const root=createRoot(document.getElementById('root'));window.renderAvatar=()=>root.render(window.photoToken?<AvatarUpload/>:null);window.renderAvatar();`, resolveDir: root, loader: 'tsx' }, define: { 'process.env.NEXT_PUBLIC_CONVEX_URL': JSON.stringify('https://fixture.convex.cloud'), 'process.env.NEXT_PUBLIC_CONVEX_SITE_URL': JSON.stringify(`${avatarSite}/`) }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'mocks', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/lib\/chatImageCopy)$/ }, args => ({ path: args.path, namespace: 'mock' }));
    build.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ loader: 'js', resolveDir: root, contents: args.path === 'convex/react' ? `export const useMutation=()=>async()=>{window.calls++;if(window.blockRemoval)await new Promise(resolve=>window.resumeAvatarRemoval=resolve);else await new Promise(r=>setTimeout(r,100));if(window.fail)throw Error('failed')}` : args.path === '@cvx/_generated/api' ? `export const api={accounts:{setAvatar:'setAvatar'}}` : args.path === '@/lib/chatImageCopy' ? `import {createCleanChatImage as clean} from './src/lib/chatImageCopy';export const createCleanChatImage=async(...args)=>{if(window.realConvert)return clean(...args);if(window.blockConvert)await new Promise(resolve=>window.resumeAvatarConversion=resolve);if(window.failConvert)throw Error('unsupported');return new File(['converted'],'photo.png',{type:'image/png'})}` : `export const useAccount=()=>({token:window.photoToken,me:{_id:window.photoToken,name:'Test Renter',email:'test@example.invalid',avatarUrl:'https://example.invalid/photo'}})` }));
  } }] });
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Security-Policy', `script-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; ${workerPolicy}`);
    if (request.url === '/vendor/heic-to/1.6.7/decoder.mjs') {
      response.setHeader('Content-Type', 'text/javascript');
      return response.end(fs.readFileSync(path.join(root, 'node_modules/heic-to/dist/csp/heic-to.min.js')));
    }
    if (request.url === '/bundle.js') return response.end(bundle.outputFiles[0].text);
    response.end('<div id="root"></div><script>window.photoToken="synthetic";window.fail=true;window.calls=0;window.uploads=[];window.fetch=async(url,options)=>{window.uploads.push({url,type:options.headers["Content-Type"],bodyType:options.body.type});window.lastUpload=options.body;window.lastUploadSignal=options.signal;if(window.blockUpload)await new Promise(resolve=>window.resumeAvatarUpload=resolve);return {ok:true}}</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-avatar-'));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome' })).chrome;
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } } assert(port);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd('Runtime.enable'); await client.cmd('Page.enable'); await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='Remove')`); attempt++) await wait(100);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Remove').click()`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Change profile photo"]').disabled`), true, 'photo changes are disabled during removal');
    await wait(150); assert.equal(await client.evaluate(`document.querySelector('[role="alert"]').textContent`), 'Could not remove your photo. Please try again.');
    const screenshot = await client.cmd('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync('/tmp/dbc-avatar-removal-error.png', Buffer.from(screenshot.data, 'base64'));
    await client.evaluate(`window.fail=false;Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Remove').click()`); await wait(150);
    assert.equal(await client.evaluate(`window.calls`), 2); assert.equal(await client.evaluate(`document.querySelector('[role="alert"]')`), null, 'a successful retry clears the error');
    const choosePhonePhoto = `(()=>{const input=document.querySelector('input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File(['phone'],'photo.heic',{type:'image/heic'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`;
    await client.evaluate(choosePhonePhoto); await wait(100);
    assert.deepEqual(await client.evaluate(`window.uploads`), [{url:`${avatarSite}/renter-avatar`,type:'image/png',bodyType:'image/png'}], 'phone photo is converted and sent to the configured HTTP actions origin instead of the cloud fallback');
    await client.evaluate(`(()=>{const input=document.querySelector('input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File(['bad'],'document.pdf',{type:'application/pdf'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="profile-photo-saved"]')`), null, 'an invalid new selection clears the previous success message');
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]').textContent`), /Choose a JPG/);
    await client.evaluate(`window.failConvert=true;${choosePhonePhoto}`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`!!document.querySelector('[role="alert"]')`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`window.uploads.length`), 1, 'unsupported conversion never uploads original HEIC bytes');
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]').textContent`), /could not prepare/);
    await client.evaluate(`window.failConvert=false;(()=>{const input=document.querySelector('input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(6*1024*1024)],'photo.jpg',{type:'image/jpeg'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.equal(await client.evaluate(`window.uploads.length`), 2, 'a large phone JPEG is converted and uploaded rather than rejected');
    assert.equal(await client.evaluate(`window.uploads[1].type`), 'image/png', 'large JPEG uses the bounded converter output');
    await client.evaluate(`(()=>{const input=document.querySelector('input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(25*1024*1024+1)],'huge.jpg',{type:'image/jpeg'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.equal(await client.evaluate(`window.uploads.length`), 2, 'oversized JPEG never reaches the upload endpoint');
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]').textContent`), /25 MB/);
    await client.evaluate(`(() => {
      window.realConvert = true;
      const input = document.querySelector('input[type=file]');
      const bytes = Uint8Array.from(atob('${realHeic}'), character => character.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([bytes], 'profile-photo.heic', {type:'image/heic'}));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', {bubbles:true}));
    })()`);
    for (let attempt = 0; attempt < 50 && await client.evaluate(`window.uploads.length`) === 2; attempt++) await wait(100);
    assert.equal(await client.evaluate(`window.uploads.length`), 3, 'a real HEIC reaches the upload endpoint');
    assert.deepEqual(await client.evaluate(`(async () => {
      const file = window.lastUpload;
      const image = await createImageBitmap(file);
      return [file.type, image.width, image.height];
    })()`), ['image/png', 64, 48], 'the upload contains a valid converted image');
    await client.evaluate(`window.realConvert=false;window.blockConvert=true;${choosePhonePhoto}`);await wait(100);
    assert.equal(await client.evaluate("typeof window.resumeAvatarConversion"),"function");
    await client.evaluate("window.photoToken='second-renter';window.renderAvatar()");await wait(100);
    await client.evaluate("window.resumeAvatarConversion()");await wait(100);
    assert.equal(await client.evaluate("window.uploads.length"),3,"A pending conversion must not upload to the previous account after switching");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="profile-photo-saved"]')`),null);

    await client.evaluate(`window.blockConvert=false;window.blockUpload=true;${choosePhonePhoto}`);await wait(100);
    assert.equal(await client.evaluate("window.uploads.length"),4,"The new account can start its own upload");
    assert.equal(await client.evaluate("window.lastUploadSignal.aborted"),false);
    await client.evaluate("window.photoToken='third-renter';window.renderAvatar()");await wait(100);
    assert.equal(await client.evaluate("window.lastUploadSignal.aborted"),true,"An account switch aborts a pending upload request");
    await client.evaluate("window.blockUpload=false;window.resumeAvatarUpload()");await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="profile-photo-saved"]')`),null,"A late upload receipt does not update the new renter");

    await client.evaluate(`window.blockRemoval=true;window.fail=true;Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Remove').click()`);await wait(50);
    await client.evaluate("window.photoToken='fourth-renter';window.renderAvatar()");await wait(50);
    await client.evaluate("window.resumeAvatarRemoval()");await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[role="alert"]')`),null,"A late removal failure does not affect the current renter");
    await client.evaluate(choosePhonePhoto);await wait(120);
    assert.equal(await client.evaluate("window.uploads.length"),5,"The current renter can upload normally after the prior work completes");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="profile-photo-saved"]')?.textContent`),"Photo saved to your account.");
    await client.evaluate(`(()=>{const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?100:ms,...args);window.blockUpload=true;${choosePhonePhoto}})()`);
    for (let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[role="alert"]')`);attempt++) await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent`),/Photo upload timed out. Check your profile/);
    assert.equal(await client.evaluate(`window.lastUploadSignal.aborted`),true,'A timed-out upload is aborted');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Change profile photo"]').disabled`),false,'The controls recover after a stalled upload');
    await client.evaluate(`window.blockUpload=false;${choosePhonePhoto}`);
    for (let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="profile-photo-saved"]')`);attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="profile-photo-saved"]')?.textContent`),'Photo saved to your account.','A subsequent upload can succeed');
    console.log('PASS avatar removal, retry, phone-photo conversion and session-scoped cancellation in a synthetic browser.');
  } finally {
    if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; } server.close(); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
