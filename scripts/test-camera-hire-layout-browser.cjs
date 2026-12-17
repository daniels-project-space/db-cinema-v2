const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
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
  const displayName = 'Sony FX3 Cinema Camera | A7SIII full frame camera rental';
  const longName = 'Camera ' + 'A'.repeat(120);
  const fx3Image = 'https://img.hygglo.com/products/274ac078-e211-4269-ab0e-c607b8cc8c28.png?cs=strip&fm=pjpg&q=70';
  const actionImage = 'https://img.hygglo.com/products/eeab64_2x-dji-osmo-action-5-pro-camera-4k-suction-cup-mount-128-gb-card-batteries-like-go-pro-hero-13.jpg?cs=strip&fm=pjpg&q=70';
  const goproImage = 'https://img.hygglo.com/products/e2ba6f_2x-go-pro-hero-12-set-4x-batteries-2x-128gb-sd-cards.jpg?cs=strip&fm=pjpg&q=70';
  const veniceImage = 'https://img.hygglo.com/fat-llama/products/sony-venice-6k-full-frame-cinema-camera--arri-alexa-mini---92351689.jpeg?cs=strip&fm=pjpg&q=70';
  const orionImage = 'https://img.hygglo.com/products/2a3e2f_atlas-orion-anamorphic-cinema-lens-set-4065100mm-2x-blue-flare-pl-mount.jpg?cs=strip&fm=pjpg&q=70';
  const redImage = 'https://img.hygglo.com/products/6485b5_red-komodo-x-6k-cinema-camera-digital-rf-arri-pl-mount-4k-monitor-3x-anamorphic-lens-remus-blazar-set-2x-v-mounts-2tb-storage.jpg?cs=strip&fm=pjpg&q=70';
  const publicMarketingListingTitle = load('src/lib/publicMarketingListingTitle.ts').publicMarketingListingTitle;
  assert.equal(publicMarketingListingTitle(displayName, 'Camera kit'), 'Sony FX3 Cinema Camera', 'normal model titles remain clean and specific');
  assert.equal(publicMarketingListingTitle(longName, 'Camera kit'), 'Camera kit', 'malformed unbroken titles receive a safe fallback outside the visible product fixture');
  const memoryTitle='256GB V90 SD Card | Camera Memory SDXC Storage Video';
  const lensTitle='2x Sony 24-70mm f2.8 GM G Master Zoom Lenses | E Mount Mirrorless Lens Camera';
  const markup = require('react-dom/server').renderToString(React.createElement(CameraHirePage, {
    description: 'Compare cinema and mirrorless camera kits for hire in London.',
    tips: ['Choose the camera for your shoot.', 'Check the included accessories.'], guide: 'camera-hire',
    cinemaCollection: React.createElement(CinemaCollection, {items:[
      {slug:'sony-venice-6k-full-frame-digital-cinema-camera-full-frame-c-947433',name:'Sony VENICE 6K',label:'Cinema camera',photo:veniceImage,bookable:true},
      {slug:'atlas-orion-40mm-65mm-100mm-2x-anamorphic-cine-cinema-prime--1029181',name:'Atlas Orion Anamorphic Set',label:'Anamorphic lenses',photo:orionImage,bookable:false},
      {slug:'red-komodo-x-6k-blazar-remus-anamorphic-v-mount-digital-cine-1029213',name:'RED KOMODO-X 6K',label:'Cinema camera',photo:redImage,bookable:false},
    ]}),
    rows: [{slug:'memory-card',title:memoryTitle},{slug:'lens-kit',title:lensTitle},{slug:'camera-one',title:displayName},{slug:'gopro-hero-12',title:'GoPro Hero 12 Kit | Action camera bundle'}],
    offers: [
      {slug:'action-camera',title:'DJI Osmo Action 5 Pro',image:actionImage,daily:34,minimumRentalDays:1},
      {slug:'gopro-hero-12',title:'GoPro Hero 12 Kit | Action camera bundle',image:goproImage,daily:28,minimumRentalDays:1},
      {slug:'memory-card',title:memoryTitle,image:'/accessory-fixture.jpg',daily:11,minimumRentalDays:1},
      {slug:'lens-kit',title:lensTitle,image:'/accessory-fixture.jpg',daily:41,minimumRentalDays:1},
      {slug:'camera-one',title:displayName,image:fx3Image,daily:47,minimumRentalDays:1},
    ]
  }));
  assert(markup.includes('fetchPriority="high"'), 'the hero chooses a photographed camera even if a camera without a photo and two non-camera listings come first');
  const continuationMarkup = require('react-dom/server').renderToString(React.createElement(CameraHirePage, {
    description: 'Camera hire in London.', tips: [], guide: 'camera-hire', rows: [], offers: [], nextAfter: 'camera-00343',
  }));
  assert.match(continuationMarkup, /href="\/hire\/camera-hire-london\?after=camera-00343"[^>]*>Continue to more cameras/, 'A bounded hidden page offers a visible continuation');
  assert.doesNotMatch(continuationMarkup, /<details/, 'The continuation is not hidden in an empty disclosure');
  for (const slug of ['memory-card','lens-kit','camera-one','gopro-hero-12']) assert(markup.includes(`href="/gear/${slug}"`), 'directory links are rendered on the server');
  const css = fs.readFileSync(dir + '/page.css', 'utf8');
  const {outputFiles} = await require('esbuild').build({
    entryPoints: [root + '/src/app/hire/[category]/page.tsx'],
    bundle: true, write: false, platform: 'node', format: 'cjs',
    jsx: 'automatic', packages: 'external',
    plugins: [{name: 'unavailable-catalogue', setup(build) {
      build.onResolve({filter: /^(?:@\/|@cvx\/|next\/|convex\/browser$)/}, ({path}) => ({path, namespace: 'fallback'}));
      build.onLoad({filter: /.*/, namespace: 'fallback'}, ({path}) => ({
        contents: ({
          'next/link': 'export default function Link(props) { return <a {...props} />; }',
          'next/navigation': 'export function notFound() { throw Error("not found"); }',
          '@/components/HirePriceRetry': fs.readFileSync(root + '/src/components/HirePriceRetry.tsx', 'utf8'),
          '@/lib/hireCategories': 'export const HIRE_CATEGORIES = [{slug:"camera-hire-london", category:"Cameras", name:"Camera hire", description:"Camera hire in London"}];',
          '@/lib/publicContentClient': 'export async function publicContentQuery() { return []; }',
          '@/lib/discovery': 'export async function publicCatalogRevision() { throw Error("fixture unavailable"); } export const discoveryCameraPage = publicCatalogRevision; export const discoveryListings = publicCatalogRevision; export const discoveryOffers = publicCatalogRevision;',
        })[path] ?? 'export const SiteHeader=()=>null, CameraHirePage=()=>null, CinemaCollection=()=>null, HireOfferGrid=()=>null, CatalogRevisionGuard=()=>null, discoveryOfferSlugs=()=>[], SITE_URL="https://example.invalid", api={}, ConvexHttpClient=null;',
        loader: 'tsx', resolveDir: root,
      }));
    }}],
  });
  const routeModule = {exports:{}};
  new Function('require', 'module', 'exports', outputFiles[0].text)(require, routeModule, routeModule.exports);
  const cursor = 'camera-one';
  const routeProps = {params:Promise.resolve({category:'camera-hire-london'}), searchParams:Promise.resolve({after:cursor})};
  assert.equal((await routeModule.exports.generateMetadata(routeProps)).alternates.canonical, '/hire/camera-hire-london?after=camera-one');
  const fallbackMarkup = require('react-dom/server').renderToStaticMarkup(await routeModule.exports.default(routeProps));
  const fontCSS = fs.readFileSync(root + '/src/app/fonts.css', 'utf8');
  const fontClass = fs.readFileSync(root + '/src/lib/siteFonts.ts', 'utf8').match(/siteFontClassName = "([^"]+)"/)[1];
  const route = '/hire/camera-hire-london';
  const server = http.createServer((req, res) => {
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(req.url)) {
      res.setHeader('content-type','font/woff2');res.end(fs.readFileSync(root+'/public'+req.url));return;
    }
    if (req.url !== route && req.url !== `${route}?after=${cursor}`) {res.writeHead(404);res.end();return;}
    const body = req.url === route ? markup : fallbackMarkup;
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end(`<!doctype html><html class="${fontClass}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Camera Hire &amp; Rental London | DB Cinema Rentals</title><style>${fontCSS}*,*::before,*::after{box-sizing:border-box}body,h1,h2,h3,p,ol,ul{margin:0}ol,ul{padding:0;list-style:none}a{color:inherit;text-decoration:none}:root{--font-display:var(--font-grotesk)}body{font-family:var(--font-inter),sans-serif}${css}</style></head><body>${body}</body></html>`);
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
    await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}${route}?after=${cursor}`});
    for (let attempt = 0; attempt < 30 && !await browser.evaluate('!!document.querySelector("#hire-catalogue-unavailable")'); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert(await browser.evaluate(`document.querySelector('a[href="${route}?after=${cursor}"]')?.textContent === 'Retry catalogue'
      && document.querySelector('a[href="/contact"]')?.textContent === 'Contact the team'`), 'the server-rendered outage view retains the cursor and provides a contact link');
    for (const width of [320, 390, 768, 900, 1280, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: width < 600});
      const target = `http://127.0.0.1:${server.address().port}${route}`;
      const previousDocument = await browser.evaluate('performance.timeOrigin');
      await browser.cmd('Page.navigate', {url: target});
      const loaded = `location.href===${JSON.stringify(target)}&&performance.timeOrigin!==${previousDocument}&&document.readyState==='complete'`;
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(loaded); attempt++) await new Promise(resolve => setTimeout(resolve, 50));
      assert(await browser.evaluate(loaded), 'The current viewport renders a fresh camera catalogue document');
      await browser.evaluate('document.fonts.ready');
      assert(await browser.evaluate(`location.pathname===${JSON.stringify(route)}&&document.title.includes('DB Cinema Rentals')&&document.querySelector('h1').textContent.includes('Camera hire London')&&getComputedStyle(document.querySelector('h1')).fontFamily.includes('Space Grotesk')&&document.fonts.check('700 36px "Space Grotesk"')&&document.fonts.check('500 14px Inter')`), 'the camera route and its production font roles are present in the fixture');
      assert.equal(await browser.evaluate(`document.querySelector('header p')?.textContent`), 'Compare cinema and mirrorless camera kits for hire in London.', 'the route-specific camera-hire description is visible in the hero at every viewport');
      assert(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'));
      assert(await browser.evaluate(`document.querySelector('a[href="/gear?cat=Cameras"]') !== null`));
      assert(await browser.evaluate(`document.querySelector('a[href="/gear/camera-one"]') !== null`));
      assert.equal(await browser.evaluate(`document.querySelector('#camera-options')?.textContent`), 'Camera kits', 'the camera listing section has a concise, direct heading');
      assert.equal(await browser.evaluate(`document.querySelector('#camera-options')?.parentElement?.querySelector('p')`), null, 'the camera listing section removes its duplicate explanatory sentence');
      assert(await browser.evaluate(`document.querySelector('header a[href="/gear/camera-one"]')?.textContent.includes('From £47/day')`), 'the featured real listing exposes its daily rate in the hero caption');
      assert(await browser.evaluate(`(() => {const link=document.querySelector('header a[href="/gear/camera-one"]'),label=[...link.querySelectorAll('span')].find(span=>span.textContent.includes('From £'));return label?.textContent==='From £47/day' && label.getBoundingClientRect().height<20})()`), 'the hero avoids a redundant “featured camera” label and keeps the rate on one clean line');
      assert(await browser.evaluate(`document.querySelector('header a[href="/gear?cat=Cameras"]')?.textContent.includes('Browse camera kits')`), 'the primary action says exactly where it leads');
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[aria-label="Featured camera kits"]')).display`), 'grid', 'featured listings use the catalogue grid treatment');
      if(width<=600) {
        assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[aria-label="Featured camera kits"]')).gridTemplateColumns.split(' ').length`), 1, 'phone-width camera cards use a full-width list so the last item is never stranded in a half row');
        assert(await browser.evaluate(`(() => {const card=document.querySelector('[aria-label="Featured camera kits"] > li a'), image=card.querySelector(':scope > div:first-child'), title=card.querySelector('h3'), price=card.querySelector(':scope > div:last-child'), cardRect=card.getBoundingClientRect(), imageRect=image.getBoundingClientRect(), titleRect=title.getBoundingClientRect(), priceRect=price.getBoundingClientRect();return getComputedStyle(card).backdropFilter.includes('blur') && imageRect.left < titleRect.left && imageRect.left < priceRect.left && cardRect.width >= innerWidth - 40 && cardRect.right <= innerWidth})()`), 'phone cards use the glass row treatment with image, title and price aligned without clipping');
      }
      if(width>600&&width<=1000) assert(await browser.evaluate(`(() => {const grid=document.querySelector('[aria-label="Featured camera kits"]'),cards=[...grid.children].map(card=>card.getBoundingClientRect()),center=(cards[0].left+cards[1].right)/2;return getComputedStyle(grid).gridTemplateColumns.split(' ').length===2 && Math.abs((cards[2].left+cards[2].right)/2-center)<3 && Math.abs(cards[2].width-cards[0].width)<3})()`), 'tablet camera cards use two columns and center the final card in its own row');
      assert(await browser.evaluate(`getComputedStyle(document.querySelector('[aria-label="Featured camera kits"] > li')).animationName.includes('camera-card-reveal')`), 'camera cards enter with the page’s staggered motion');
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/camera-one"] h3')?.textContent`), 'Sony FX3 Cinema Camera', 'camera hire cards show a clean public title while retaining the canonical listing URL');
      assert.equal(await browser.evaluate(`document.querySelector('header a[href="/gear/camera-one"] strong')?.textContent`), 'Sony FX3 Cinema Camera', 'the camera hero shows the clean public title');
      assert.equal(await browser.evaluate(`document.querySelector('details a[href="/gear/camera-one"]')?.textContent.includes('A7SIII')`), false, 'the camera directory does not expose search-tag text');
      await browser.evaluate(`document.querySelectorAll('[aria-label="Featured camera kits"] img, header img').forEach(image=>image.loading='eager')`);
      for (let attempt=0;attempt<80;attempt++) {
        if (await browser.evaluate(`(() => [...document.querySelectorAll('[aria-label="Featured camera kits"] a[href="/gear/camera-one"] img, [aria-label="Featured camera kits"] a[href="/gear/action-camera"] img, [aria-label="Featured camera kits"] a[href="/gear/gopro-hero-12"] img, header img')].every(image=>image.complete&&image.naturalWidth>0))()`)) break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert(await browser.evaluate(`(() => {const image=document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/camera-one"] img');return image && image.src===${JSON.stringify(fx3Image)} && image.complete && image.naturalWidth>0})()`), 'the FX3 card displays its actual listing photo');
      assert(await browser.evaluate(`(() => {const image=document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/action-camera"] img');return image && image.src===${JSON.stringify(actionImage)} && image.complete && image.naturalWidth>0 && image.src!==document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/camera-one"] img')?.src})()`), 'the DJI card displays its own distinct actual listing photo');
      assert(await browser.evaluate(`(() => {const image=document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/gopro-hero-12"] img');return image && image.src===${JSON.stringify(goproImage)} && image.complete && image.naturalWidth>0 && image.src!==document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/camera-one"] img')?.src && image.src!==document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/action-camera"] img')?.src})()`), 'the GoPro card displays a third distinct actual listing photo');
      assert(await browser.evaluate(`(() => {const link=document.querySelector('header a[href="/gear/camera-one"]'),image=link?.querySelector('img');return image && image.src===${JSON.stringify(fx3Image)} && image.complete && image.naturalWidth>0 && link.getAttribute('aria-label').includes('check dates')})()`), 'the hero displays and links directly to the featured camera, never the first accessory');
      assert(await browser.evaluate(`!document.querySelector('[aria-label="Featured camera kits"] a[href="/gear/memory-card"], [aria-label="Featured camera kits"] a[href="/gear/lens-kit"]')`), 'memory and lens kits keep directory links without being presented as camera bodies');
      assert(await browser.evaluate(`(() => {const hero=document.querySelector('header'), actions=[...hero.querySelectorAll('a')].map(link=>link.getBoundingClientRect());return actions.every(rect=>rect.left>=0 && rect.right<=innerWidth && rect.width>=44 && rect.height>=44) && (actions[0].right<=actions[1].left || actions[0].bottom<=actions[1].top)})()`), 'hero actions remain readable, separate and touch-sized');
      if(width===768||width===900) assert(await browser.evaluate(`(() => {const [primary,secondary]=[...document.querySelector('header').querySelectorAll('a')].slice(0,2).map(link=>link.getBoundingClientRect());return Math.abs(primary.top-secondary.top)<3&&primary.right<=secondary.left})()`), 'tablet hero CTAs stay side by side in the split composition');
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
      for (let attempt=0;attempt<80;attempt++) {
        if (await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] img')].every(img=>img.complete&&img.naturalWidth>0)`)) break;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[aria-labelledby="cinema-collection"] a')].map(link=>{
        const bounds=link.getBoundingClientRect(),photo=link.querySelector('img');
        return [link.getAttribute('href'),photo.getAttribute('src'),photo.complete&&photo.naturalWidth>0,
          bounds.left>=0&&bounds.right<=innerWidth,link.textContent.includes('View kit & dates')];
      })`),[
        ['/gear/sony-venice-6k-full-frame-digital-cinema-camera-full-frame-c-947433',veniceImage,true,true,true],
        ['/gear/atlas-orion-40mm-65mm-100mm-2x-anamorphic-cine-cinema-prime--1029181',orionImage,true,true,false],
        ['/gear/red-komodo-x-6k-blazar-remus-anamorphic-v-mount-digital-cine-1029213',redImage,true,true,false],
      ],'Camera and lens cards show their own photos and use a browsing action when checkout is unavailable');
      assert.equal(await browser.evaluate(`new Set([...document.querySelectorAll('[aria-labelledby="cinema-collection"] img')].map(image=>image.currentSrc)).size`),3,'The three spotlight cards must use distinct listing photographs');
      assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('a[href="/gear/sony-venice-6k-full-frame-digital-cinema-camera-full-frame-c-947433"]').closest('ul')).gridTemplateColumns.split(' ').length`),width>=700?3:1,'The three-card spotlight stays balanced at tablet and desktop widths and stacks cleanly on phones');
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
      fs.writeFileSync(`/tmp/dbc-camera-hire-pass75-cinema-${width}.png`, Buffer.from(cinemaShot.data, 'base64'));
      if (width === 320) assert(await browser.evaluate(`(() => {const heading=document.querySelector('#camera-options').getBoundingClientRect();const link=Array.from(document.querySelectorAll('a')).find(element=>element.textContent.includes('View all cameras')).getBoundingClientRect();return link.top >= heading.bottom && link.height >= 44})()`));
      await browser.evaluate('document.querySelector("summary").click()');
      assert(await browser.evaluate('document.querySelector("details").open'));
      assert(await browser.evaluate(`(() => {const link=document.querySelector('details a[href="/gear/gopro-hero-12"]');return link && link.textContent.includes('GoPro Hero 12 Kit') && !link.textContent.includes('Action camera bundle') && link.scrollWidth<=link.clientWidth})()`), 'the directory keeps the real GoPro model name and hides search-tag text');
      await browser.evaluate('document.querySelector("summary").click(); window.scrollTo(0,0)');
      const shot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-pass75-${width}.png`, Buffer.from(shot.data, 'base64'));
      await browser.evaluate('document.querySelector("#camera-options").scrollIntoView()');
      const offersShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-pass75-offers-${width}.png`, Buffer.from(offersShot.data, 'base64'));
      await browser.evaluate('document.querySelector("#before-you-book").scrollIntoView()');
      const guideShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-pass75-guide-${width}.png`, Buffer.from(guideShot.data, 'base64'));
      await browser.evaluate('document.querySelector("summary").click(); document.querySelector("summary").scrollIntoView()');
      assert(await browser.evaluate(`(() => {const links=[...document.querySelectorAll('details a')];return links.every(link=>{const bounds=link.getBoundingClientRect();return bounds.left>=0 && bounds.right<=innerWidth && bounds.height>0})})()`));
      const directoryShot = await browser.cmd('Page.captureScreenshot', {format:'png'});
      fs.writeFileSync(`/tmp/dbc-camera-hire-pass75-directory-${width}.png`, Buffer.from(directoryShot.data, 'base64'));
    }
    await browser.cmd('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value:'reduce'}]});
    assert(await browser.evaluate(`(() => {const aperture=document.querySelector('svg[viewBox="0 0 200 200"]');return getComputedStyle(aperture).animationName === 'none' && getComputedStyle(aperture.parentElement).animationName === 'none'})()`));
    assert(await browser.evaluate(`getComputedStyle(document.querySelector('header img')).animationName === 'none'`));
    assert(await browser.evaluate(`getComputedStyle(document.querySelector('[aria-label="Featured camera kits"] > li')).animationName === 'none'`));
    await browser.evaluate('window.scrollTo(0,0)');
    const visibleAction = await browser.evaluate(`(() => {const rect=document.querySelector('a[href="/gear?cat=Cameras"]').getBoundingClientRect();return {x:rect.left+rect.width/2,y:rect.top+rect.height/2}})()`);
    await browser.cmd('Input.dispatchMouseEvent', {type:'mouseMoved', x:visibleAction.x, y:visibleAction.y});
    assert(await browser.evaluate(`getComputedStyle(document.querySelector('a[href="/gear?cat=Cameras"]')).transform === 'none'`));
    console.log('PASS camera hire hierarchy, three distinct live listing photos, clean/fallback titles, rates, grid layout, links, directory, motion and reduced-motion behavior at 320, 390, 768, 900, 1280 and 1440 px. Screenshots: /tmp/dbc-camera-hire-pass75-{width}.png and /tmp/dbc-camera-hire-pass75-offers-{width}.png.');
  } finally {
    if(browser){browser.close();await fetch((process.env.DBC_CDP_URL||'http://localhost:9224')+'/json/close/'+browser.tabId,{signal:AbortSignal.timeout(2000)}).catch(()=>{});}
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error => {console.error(error);process.exitCode=1});
