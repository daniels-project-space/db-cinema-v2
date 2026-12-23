const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const esbuild = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const root = path.resolve(__dirname, '..');
  // Use the same utility classes and account styles as the rendered avatars.
  const utilities = await postcss([tailwind({ base: root })]).process(
    '@import "tailwindcss" source(none); @source "./src/components/account/AvatarUpload.tsx"; @source "./src/components/admin/AccountAvatarPhoto.tsx"; @source "./src/components/rentals/ChatIdentity.tsx";',
    { from: path.join(root, 'photo-test.css') },
  );
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{AvatarUpload}from'./src/components/account/AvatarUpload';import{AccountAvatarPhoto}from'./src/components/admin/AccountAvatarPhoto';import{ChatAvatar}from'./src/components/rentals/ChatIdentity';import{HyggloTrustTile}from'./src/components/HyggloReviewShowcase';import{useRecoverablePhoto}from'./src/components/account/useRecoverablePhoto';function SharedPhoto({url}){const photo=useRecoverablePhoto(url);return url&&!photo.failed?<img src={url} onError={photo.onError}/>:<span>fallback</span>}const root=createRoot(document.getElementById('root'));window.showPhoto=photo=>{window.profilePhoto=photo;window.draw()};window.showReview=photo=>{window.reviewPhoto=photo;window.draw()};window.showShared=photo=>{window.sharedPhoto=photo;window.draw()};window.draw=()=>root.render(<><div id="profile"><AvatarUpload/></div><div id="admin"><AccountAvatarPhoto src="/admin.png" name="Test Renter" imageClassName="" fallbackClassName="initial"/></div><div id="chat"><ChatAvatar sender="renter" name="Test Renter" photo="/chat.png"/></div><div id="review"><HyggloTrustTile reviews={[{_id:'review',author:'Reviewer',authorImage:window.reviewPhoto,rating:5,text:'Good',product:null}]}/></div><div id="shared"><SharedPhoto url={window.sharedPhoto}/></div></>);window.showReview('/review.png');window.showPhoto('/profile.png');`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'mocks', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|next\/image|next\/link)$/ }, args => ({ path: args.path, namespace: 'mock' }));
    build.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ loader: 'jsx', resolveDir: root, contents: args.path === 'convex/react' ? `export const useMutation=()=>async()=>{}` : args.path === '@cvx/_generated/api' ? `export const api={accounts:{setAvatar:'setAvatar'}}` : args.path === 'next/image' ? `import React from 'react';export default props=><img {...props}/>` : args.path === 'next/link' ? `import React from 'react';export default ({children,...props})=><a {...props}>{children}</a>` : `export const useAccount=()=>({token:'synthetic',me:{name:'Test Renter',email:'test@example.invalid',avatarUrl:window.profilePhoto}})` }));
  } }] });
  const counts = { '/profile.png': 0, '/admin.png': 0, '/chat.png': 0, '/failing.png': 0, '/other.png': 0, '/review.png': 0, '/review-failing.png': 0, '/review-other.png': 0 };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') return response.end(bundle.outputFiles[0].text);
    if (request.url === '/styles.css') {
      response.setHeader('Content-Type', 'text/css');
      return response.end(utilities.css + '\n#admin { width:52px; height:52px; overflow:hidden; border-radius:50% }');
    }
    if (request.url in counts) {
      counts[request.url]++;
      response.setHeader('Cache-Control', 'no-store');
      if (request.url === '/failing.png' || request.url === '/review-failing.png' || (!['/other.png','/review-other.png'].includes(request.url) && counts[request.url] === 1)) { response.statusCode = 503; return request.url === '/profile.png' ? setTimeout(() => response.end(), 500) : response.end(); }
      response.setHeader('Content-Type', 'image/png'); return response.end(png);
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<link rel="stylesheet" href="/styles.css"><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-profile-recovery-'));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome' })).chrome;
  let browser;
  try {
    let port; for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = global.__dbcLaunch0.port; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; browser = await connect();
    await browser.cmd('Runtime.enable'); await browser.cmd('Page.enable'); await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    const until = async expression => { for (let attempt = 0; attempt < 120; attempt++) { if (await browser.evaluate(expression)) return; await wait(50); } throw Error(`Timed out: ${expression}; page: ${await browser.evaluate('document.body.innerHTML.slice(0,500)')}`); };
    await until(`document.querySelector('#profile img')?.getAttribute('src')==='/profile.png'`);
    assert.equal(await browser.evaluate(`document.querySelector('#profile img').style.opacity`), '0', 'The profile photo remains hidden until it loads');
    assert.match(await browser.evaluate(`document.querySelector('#profile button').textContent`), /TR/, 'Initials remain visible while the profile photo loads');
    await until(`document.querySelector('#profile button')?.textContent.includes('TR') && document.querySelector('#chat')?.textContent.includes('T')`);
    await until(`document.querySelector('#profile img')?.naturalWidth>0 && document.querySelector('#chat img')?.naturalWidth>0`);
    assert.equal(counts['/profile.png'], 2); assert.equal(counts['/chat.png'], 2);
    await until(`document.querySelector('#admin img')?.naturalWidth>0`);
    assert.equal(counts['/admin.png'], 2, 'The admin customer avatar retries a temporary storage-image failure');
    await until(`document.querySelector('#review img[src="/review.png"]')?.naturalWidth>0`);assert.equal(counts['/review.png'],2,'Public reviewer photo retries a temporary failure');
    const initialFailureCount = counts['/failing.png'];
    await browser.evaluate(`window.showShared('/failing.png')`);
    for (let attempt = 0; attempt < 120 && counts['/failing.png'] === initialFailureCount; attempt++) await wait(50);
    assert.ok(counts['/failing.png'] > initialFailureCount, 'The shared photo requested the failing source');
    await until(`!!document.querySelector('#shared span')`);
    await browser.evaluate(`window.showShared('/other.png')`);
    await wait(100);
    assert.equal(await browser.evaluate(`document.querySelector('#shared img')?.getAttribute('src')`), '/other.png', 'A new photo must display immediately after the old URL fails, without waiting for its retry');
    counts['/failing.png']=0; counts['/other.png']=0;
    await browser.evaluate(`window.showReview('/review-failing.png')`);await wait(1800);assert.equal(counts['/review-failing.png'],2,'Broken public review photo has one automatic retry');
    await browser.evaluate(`window.showReview('/review-other.png')`);await until(`document.querySelector('#review img[src="/review-other.png"]')?.naturalWidth>0`);
    await browser.evaluate(`window.showReview('/review-failing.png')`);await wait(1800);assert.equal(counts['/review-failing.png'],4,'Public review A→B→A starts a fresh retry lifecycle');
    const button = await browser.evaluate(`(()=>{const r=document.querySelector('#profile button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await browser.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', ...button });
    assert(await browser.evaluate(`(()=>{const b=document.querySelector('#profile button'),r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`), 'profile photo is not covered at its center');
    assert(await browser.evaluate(`(()=>{const img=document.querySelector('#profile img'),r=img.getBoundingClientRect(),s=getComputedStyle(img);return img.naturalWidth>0 && s.opacity==='1' && s.visibility==='visible' && r.width>=40 && r.height>=40})()`), 'hovering keeps the profile photo visible and sized');
    await browser.evaluate(`window.showPhoto('/failing.png')`);
    await until(`document.querySelector('#profile button')?.textContent.includes('TR')`);
    await wait(1800); assert.equal(counts['/failing.png'], 2, 'one automatic retry only for a persistently failing source');
    await browser.evaluate(`window.showPhoto('/other.png')`);
    await until(`document.querySelector('#profile img')?.getAttribute('src')==='/other.png' && document.querySelector('#profile img').naturalWidth>0`);
    await browser.evaluate(`window.showPhoto('/failing.png')`);
    await until(`document.querySelector('#profile button')?.textContent.includes('TR')`);
    await wait(1800); assert.equal(counts['/failing.png'], 4, 'returning A to B to A gives A a new automatic retry');
    await browser.evaluate(`window.showPhoto(null)`);
    await until(`document.querySelector('#profile button')?.textContent.includes('TR') && !document.querySelector('#profile img')`);
    await browser.evaluate(`window.showPhoto('/failing.png')`);
    await wait(1800); assert.equal(counts['/failing.png'], 6, 'removal and re-selection also starts a fresh retry lifecycle');
    console.log('PASS photo failure recovery, hover, A→B→A, and remove/reselect lifecycles.');
  } finally {
    browser?.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
