const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(root + '/scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-camera-hire-'));
  await require('esbuild').build({entryPoints: [root + '/src/components/CameraHirePage.tsx'], outfile: dir + '/page.js', bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', plugins: [{name: 'link', setup(build) {
    build.onResolve({filter: /^next\/link$/}, () => ({path: 'link', namespace: 'fixture'}));
    build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({loader: 'tsx', resolveDir: root, contents: 'import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}'}));
  }}]});
  const React = require('react');
  const {CameraHirePage, CinemaCollection} = require(dir + '/page.js');
  const displayName = 'A longer camera listing for a complete production kit';
  const longName = 'Camera ' + 'A'.repeat(120);
  const memoryTitle='256GB V90 SD Card | Camera Memory SDXC Storage Video';
  const lensTitle='2x Sony 24-70mm f2.8 GM G Master Zoom Lenses | E Mount Mirrorless Lens Camera';
  const markup = require('react-dom/server').renderToString(React.createElement(CameraHirePage, {
    description: 'Compare cinema and mirrorless camera kits for hire in London.',
    tips: ['Choose the camera for your shoot.', 'Check the included accessories.'], guide: 'camera-hire',
    cinemaCollection: React.createElement(CinemaCollection, {items:[
      {slug:'sony-venice-6k-full-frame-digital-cinema-camera-full-frame-c-947433',name:'Sony VENICE 6K',label:'Cinema camera',photo:'/spotlight/venice.jpg',bookable:true},
      {slug:'atlas-orion-40mm-65mm-100mm-2x-anamorphic-cine-cinema-prime--1029181',name:'Atlas Orion Anamorphic Set',label:'Anamorphic lenses',photo:'/spotlight/orion.jpg',bookable:false},
      {slug:'red-komodo-x-6k-blazar-remus-anamorphic-v-mount-digital-cine-1029213',name:'RED KOMODO-X 6K',label:'Cinema camera',photo:'/spotlight/red.jpg',bookable:false},
    ]}),
    rows: [{slug:'memory-card',title:memoryTitle},{slug:'lens-kit',title:lensTitle},{slug:'camera-one',title:displayName},{slug:'camera-long',title:longName}],
    offers: [
      {slug:'action-camera',title:'DJI Osmo Action 5 Pro',image:'/arri-deconstruct-poster.jpg',daily:34,minimumRentalDays:1},
      {slug:'memory-card',title:memoryTitle,image:'/accessory-fixture.jpg',daily:11,minimumRentalDays:1},
      {slug:'lens-kit',title:lensTitle,image:'/accessory-fixture.jpg',daily:41,minimumRentalDays:1},
      {slug:'camera-long',title:longName,image:null,daily:200,minimumRentalDays:1},
      {slug:'camera-one',title:displayName,image:'/arri-deconstruct-poster.jpg',daily:47,minimumRentalDays:1},
    ]
  }));
  assert(markup.includes('fetchPriority="high"'), 'the hero chooses a photographed camera even if a camera without a photo and two non-camera listings come first');
  for (const slug of ['memory-card','lens-kit','camera-one','camera-long']) assert(markup.includes(`href="/gear/${slug}"`), 'directory links are rendered on the server');
  const css = fs.readFileSync(dir + '/page.css', 'utf8');
  const fontCSS = fs.readFileSync(root + '/src/app/fonts.css', 'utf8');
  const fontClass = fs.readFileSync(root + '/src/lib/siteFonts.ts', 'utf8').match(/siteFontClassName = "([^"]+)"/)[1];
  const route = '/hire/camera-hire-london';
  const server = http.createServer((req, res) => {
    if (req.url === '/arri-deconstruct-poster.jpg' || /^\/spotlight\/(?:venice|orion|red)\.jpg$/.test(req.url)) {
      res.setHeader('content-type','image/jpeg');res.end(fs.readFileSync(root+'/public/arri-deconstruct-poster.jpg'));return;
    }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(req.url)) {
      res.setHeader('content-type','font/woff2');res.end(fs.readFileSync(root+'/public'+req.url));return;
    }
    if (req.url !== route) {res.writeHead(404);res.end();return;}
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end(`<!doctype html><html class="${fontClass}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Camera Hire &amp; Rental London | DB Cinema Rentals</title><style>${fontCSS}*,*::before,*::after{box-sizing:border-box}body,h1,h2,h3,p,ol,ul{margin:0}ol,ul{padding:0;list-style:none}a{color:inherit;text-decoration:none}:root{--font-display:var(--font-grotesk)}body{font-family:var(--font-inter),sans-serif}${css}</style></head><body>${markup}</body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-camera-hire-chrome-'));
  const chrome = spawn(process.env.CHROME_BIN || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], {stdio: 'ignore'});
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; break; }
      catch { await new Promise(resolve => setTimeout(resolve, 100)); }
    }
    assert(port, 'the isolated browser starts');
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect('about:blank');
    await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable');
    for (const width of [320, 390, 768, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: width < 600});
      await browser.cmd('Page.navigate', {url: `http://127.0.0.1:${server.address().port}${route}`});
      await new Promise(resolve => setTimeout(resolve, 250));
      await browser.evaluate('document.fonts.ready');
      assert(await browser.evaluate(`location.pathname===${JSON.stringify(route)}&&document.title.includes('DB Cinema Rentals')&&document.querySelector('h1').textContent.includes('Camera hire London')&&getComputedStyle(document.querySelector('h1')).fontFamily.includes('Space Grotesk')&&document.fonts.check('700 36px "Space Grotesk"')&&document.fonts.check('500 14px Inter')`), 'the camera route and its production font roles are present in the fixture');
      assert(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'));
      assert(await browser.evaluate(`document.querySelector('a[href="/gear?cat=Cameras"]') !== null`));
      assert(await browser.evaluate(`document.querySelector('a[href="/gear/camera-one"]') !== null`));
      assert(await browser.evaluate(`(() => {const image=document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/camera-one"] img');return image && image.getAttribute('src')==='/arri-deconstruct-poster.jpg' && image.complete && image.naturalWidth>0})()`), 'the listing card displays its own catalogue image');
      assert(await browser.evaluate(`(() => {const link=document.querySelector('header a[href="/gear/camera-one"]'),image=link?.querySelector('img');return image && image.getAttribute('src')==='/arri-deconstruct-poster.jpg' && image.complete && image.naturalWidth>0 && link.getAttribute('aria-label').includes('check dates')})()`), 'the hero displays and links directly to the featured camera, never the first accessory');
      assert(await browser.evaluate(`!document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/memory-card"], [aria-label="Featured camera kits"] a[href="/gear/lens-kit"]')`), 'memory and lens kits keep directory links without being presented as camera bodies');
      assert(await browser.evaluate(`(() => {const card=document.querySelector('a[href="/gear/camera-long"]'), title=card.querySelector('h3'), bounds=card.getBoundingClientRect(), text=title.getBoundingClientRect();return text.left>=bounds.left && text.right<=bounds.right && title.scrollWidth<=title.clientWidth})()`), 'unbroken catalogue titles fit within their card');
      assert(await browser.evaluate(`(() => {const hero=document.querySelector('header'), actions=[...hero.querySelectorAll('a')].map(link=>link.getBoundingClientRect());return actions.every(rect=>rect.left>=0 && rect.right<=innerWidth && rect.width>=44 && rect.height>=44) && (actions[0].right<=actions[1].left || actions[0].bottom<=actions[1].top)})()`), 'hero actions remain readable, separate and touch-sized');
      await browser.evaluate(`document.querySelector('nav[aria-label="Breadcrumb"] a[href="/gear"]').focus()`);
      await browser.cmd('Input.dispatchKeyEvent', {type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
      await browser.cmd('Input.dispatchKeyEvent', {type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
      assert(await browser.evaluate(`(() => {const action=document.querySelector('a[href="/gear?cat=Cameras"]');return document.activeElement === action && action.matches(':focus-visible') && getComputedStyle(action).outlineStyle !== 'none'})()`));
      for (let tab = 0; tab < 2; tab++) {
        await browser.cmd('Input.dispatchKeyEvent', {type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
        await browser.cmd('Input.dispatchKeyEvent', {type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9});
      }
      assert(await browser.evaluate(`(() => {const hero=document.querySelector('header a[href="/gear/camera-one"]');return document.activeElement === hero && hero.matches(':focus-visible') && getComputedStyle(hero).outlineOffset === '-5px'})()`), 'the featured camera art opens a keyboard-focusable listing without a clipped focus ring');
      await browser.evaluate('document.activeElement.blur()');
      await browser.evaluate('document.querySelector("#cinema-collection").scrollIntoView()');
      await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] img')].forEach(img=>{img.loading='eager'})`);
      for (let attempt=0;attempt<30;attempt++) {
        if (await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] img')].every(img=>img.complete&&img.naturalWidth>0)`)) break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] a')].map(link=>{
        const bounds=link.getBoundingClientRect(),photo=link.querySelector('img');
        return [link.getAttribute('href'),photo.getAttribute('src'),photo.complete&&photo.naturalWidth>0,
          bounds.left>=0&&bounds.right<=innerWidth,link.textContent.includes('View kit & dates')];
      })`),[
        ['/gear/sony-venice-6k-full-frame-digital-cinema-camera-full-frame-c-947433','/spotlight/venice.jpg',true,true,true],
        ['/gear/atlas-orion-40mm-65mm-100mm-2x-anamorphic-cine-cinema-prime--1029181','/spotlight/orion.jpg',true,true,false],
        ['/gear/red-komodo-x-6k-blazar-remus-anamorphic-v-mount-digital-cine-1029213','/spotlight/red.jpg',true,true,false],
      ],'Camera and lens cards show their own photos and use a browsing action when checkout is unavailable');
      assert(await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] a')].every(link=>{
        const title=link.querySelector('h3').getBoundingClientRect();
        const action=link.querySelector('h3 + span').getBoundingClientRect();
        return title.bottom<=action.top&&title.width>0&&action.width>0;
      })`),'The product name remains above its action at narrow and wide widths');
      if(width<=600) assert(await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] a')].every(link=>{
        const [photo,copy]=[...link.children].map(element=>element.getBoundingClientRect());
        return photo.right<=copy.left&&photo.bottom>copy.top&&copy.bottom>photo.top;
      })`),'Compact mobile cards keep the photo and copy in the same row');
      const cinemaShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-cinema-${width}.png`, Buffer.from(cinemaShot.data, 'base64'));
      if (width === 320) assert(await browser.evaluate(`(() => {const heading=document.querySelector('#camera-options').getBoundingClientRect();const link=Array.from(document.querySelectorAll('a')).find(element=>element.textContent.includes('All cameras')).getBoundingClientRect();return link.top >= heading.bottom && link.height >= 44})()`));
      await browser.evaluate('document.querySelector("summary").click()');
      assert(await browser.evaluate('document.querySelector("details").open'));
      assert(await browser.evaluate(`(() => {const link=document.querySelector('details a[href="/gear/camera-long"]');return link.scrollWidth<=link.clientWidth})()`), 'unbroken catalogue titles fit inside the expanded directory');
      await browser.evaluate('document.querySelector("summary").click(); window.scrollTo(0,0)');
      const shot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-refined-${width}.png`, Buffer.from(shot.data, 'base64'));
      await browser.evaluate('document.querySelector("#camera-options").scrollIntoView()');
      const offersShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-offers-refined-${width}.png`, Buffer.from(offersShot.data, 'base64'));
      await browser.evaluate('document.querySelector("#before-you-book").scrollIntoView()');
      const guideShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-guide-refined-${width}.png`, Buffer.from(guideShot.data, 'base64'));
      await browser.evaluate('document.querySelector("summary").click(); document.querySelector("summary").scrollIntoView()');
      assert(await browser.evaluate(`(() => {const links=[...document.querySelectorAll('details a')];return links.every(link=>{const bounds=link.getBoundingClientRect();return bounds.left>=0 && bounds.right<=innerWidth && bounds.height>0})})()`));
      const directoryShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-directory-refined-${width}.png`, Buffer.from(directoryShot.data, 'base64'));
    }
    await browser.cmd('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value:'reduce'}]});
    assert(await browser.evaluate(`(() => {const aperture=document.querySelector('svg[viewBox="0 0 200 200"]');return getComputedStyle(aperture).animationName === 'none' && getComputedStyle(aperture.parentElement).animationName === 'none'})()`));
    assert(await browser.evaluate(`getComputedStyle(document.querySelector('header img')).animationName === 'none'`));
    await browser.evaluate('window.scrollTo(0,0)');
    const visibleAction = await browser.evaluate(`(() => {const rect=document.querySelector('a[href="/gear?cat=Cameras"]').getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2}})()`);
    await browser.cmd('Input.dispatchMouseEvent', {type:'mouseMoved', x:visibleAction.x, y:visibleAction.y});
    assert(await browser.evaluate(`getComputedStyle(document.querySelector('a[href="/gear?cat=Cameras"]')).transform === 'none'`));
    console.log('PASS camera hire layout, links, directory and reduced motion at 320, 390, 768 and 1440 px (synthetic listings).');
  } finally {
    if(browser){browser.close();await fetch((process.env.DBC_CDP_URL||'http://localhost:9224')+'/json/close/'+browser.tabId,{signal:AbortSignal.timeout(2000)}).catch(()=>{});}
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error => {console.error(error);process.exitCode=1});
