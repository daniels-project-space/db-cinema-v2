const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(root+'/scripts/test-membership-browser.cjs','utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-fx3-page-'));
 await require('esbuild').build({entryPoints:{fx3:root+'/src/app/hire/sony-fx3-hire-london/page.tsx',category:root+'/src/app/hire/[category]/page.tsx'},outdir:dir,bundle:true,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'fixture',setup(build){
  build.onResolve({filter:/^(next\/link|next\/navigation|@\/components\/SiteHeader|@\/components\/CatalogRevisionGuard|@\/components\/LiveHirePrices|@\/lib\/discovery|@\/lib\/publicContentClient)$/},args=>({path:args.path,namespace:'mock'}));
  build.onLoad({filter:/.*/,namespace:'mock'},args=>({loader:'tsx',resolveDir:root,contents:args.path==='next/link'?'import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}':args.path==='next/navigation'?'export function notFound(){throw Error("NOT_FOUND")}':args.path==='@/lib/publicContentClient'?'export async function publicContentQuery(){return []}':args.path.endsWith('SiteHeader')?'export function SiteHeader(){return null}':args.path.endsWith('CatalogRevisionGuard')?'import React from "react";export function CatalogRevisionGuard({children}){return <>{children}</>}':args.path.endsWith('LiveHirePrices')?fs.readFileSync(root+'/scripts/fixtures/live-hire-prices-test-double.tsx','utf8'):`export async function publicCatalogRevision(){return 'v1:0'};export async function discoveryListings(){return [{slug:'sony-fx3-body',title:'Sony FX3 Body',category:'Cameras'},{slug:'fx3-kit',title:'Sony FX3 Lens Kit',category:'Cameras'},{slug:'fx3-marketing',title:'Sony FX3 Marketing',category:'Cameras'},{slug:'lens-fixture',title:'Fixture E Lens',category:'Lenses'}]};export async function discoveryOffers(){if(globalThis.fixtureHireReadFails)throw Error("Private fixture catalogue failure");return [{slug:'sony-fx3-body',title:'Sony FX3 Body',category:'Cameras',daily:47,image:null,minimumRentalDays:1,included:['FX3 body','Battery'],optionalAvailable:true,lensMount:'E'},{slug:'fx3-kit',title:'Sony FX3 Lens Kit',category:'Cameras',daily:70,image:null,minimumRentalDays:2},{slug:'lens-fixture',title:'Fixture E Lens',category:'Lenses',daily:25,image:null,minimumRentalDays:1,included:['Lens','Cap'],lensMount:'E'}]};export async function discoveryCameraPage(after){return after==='empty-end'?{page:[],nextAfter:null}:after==='empty-middle'?{page:[],nextAfter:'next-camera'}:after?{page:[{slug:'second-camera',title:'Second camera',category:'Cameras'}],nextAfter:null}:{page:[{slug:'sony-fx3-body',title:'Sony FX3 Body',category:'Cameras'}],nextAfter:'sony-fx3-body'}}` }));
 }}]});
 const fx3Page=require(dir+'/fx3.js').default;
 const html=require('react-dom/server').renderToString(await fx3Page());
 let unavailable;
 globalThis.fixtureHireReadFails=true;
 try {
  unavailable=require('react-dom/server').renderToString(await fx3Page());
  assert.match(unavailable,/Sony FX3 hire in London/);
  assert.match(unavailable,/couldn.t load FX3 prices/i,'The page explains a temporary catalogue failure');
  assert.match(unavailable,/href="\/hire\/sony-fx3-hire-london"[^>]*>Retry catalogue/,'FX3 visitors can retry a failed catalogue read');
  assert.match(unavailable,/href="\/gear\?q=Sony%20FX3"/,'The recovery view retains model-specific gear navigation');
 } finally { delete globalThis.fixtureHireReadFails; }
 const plain=html.replace(/<!--.*?-->/g,'');assert(plain.includes('Sony FX3 Body')&&plain.includes('£47 per day'));assert(plain.includes('2-day minimum'));assert(plain.includes('FX3 body · Battery'));assert(plain.includes('Optional equipment may be available'));assert(plain.includes('Listed lens mount: E'));assert(!plain.includes('FX3 Marketing'));assert(plain.includes('href="/gear/sony-fx3-body"'));assert(!/Waterstones|WC2N 5EJ/.test(plain));
 const category=require(dir+'/category.js'),props=after=>({params:Promise.resolve({category:'camera-hire-london'}),searchParams:Promise.resolve(after===undefined?{}:{after})});
 const renderCategory=async parameters=>{const search=await parameters.searchParams;globalThis.fixtureHireAfter=search.after??null;return require('react-dom/server').renderToString(await category.default(parameters));};
 const first=await renderCategory(props());assert(first.includes('href="/hire/camera-hire-london?after=sony-fx3-body"'));
 const second=await renderCategory(props('sony-fx3-body'));assert(second.includes('Second camera'));assert(!second.includes('Next camera listings'));
 assert(first.includes('Choose the<br/><em>right kit.</em>'));assert(first.includes('href="/guides/camera-hire-london-guide"'));
 assert(first.includes('CameraHirePage_offerGridTwo'), 'Two camera offers use a balanced two-column grid');assert(first.includes('CAMERA KIT'), 'Listings without photos use the custom aperture artwork');
 assert.equal((await category.generateMetadata(props())).title,'Camera Hire London | Cinema Camera Rental');
 assert.equal((await category.generateMetadata(props('sony-fx3-body'))).alternates.canonical,'/hire/camera-hire-london');

 const emptyEnd=await category.generateMetadata(props('empty-end'));assert.equal(emptyEnd.alternates.canonical,'/hire/camera-hire-london');assert.equal(emptyEnd.robots,undefined);
 const emptyHtml=await renderCategory(props('empty-end'));assert(emptyHtml.includes('There are no more cameras on this page'));assert(emptyHtml.includes('href="/hire/camera-hire-london"'));
 const middleMeta=await category.generateMetadata(props('empty-middle'));assert.equal(middleMeta.robots,undefined);assert.equal(middleMeta.alternates.canonical,'/hire/camera-hire-london');
 const middleHtml=await renderCategory(props('empty-middle'));assert(middleHtml.includes('after=next-camera'));assert(!middleHtml.includes('There are no more cameras on this page'));

 const lensProps={params:Promise.resolve({category:'lens-hire-london'}),searchParams:Promise.resolve({})};
 const lensHtml=(await renderCategory(lensProps)).replace(/<!--.*?-->/g,'');
 assert.equal((await category.generateMetadata(lensProps)).title,'Lens Hire London | Camera Lens Rental');
 assert(lensHtml.includes('Compare lens rental options'));assert(lensHtml.includes('Fixture E Lens'));assert(lensHtml.includes('£25 per day'));assert(lensHtml.includes('Lens · Cap'));assert(lensHtml.includes('Listed lens mount: E'));assert(lensHtml.includes('href="/gear/lens-fixture"'));assert(lensHtml.includes('Choosing a lens for your shoot'));assert(lensHtml.includes('href="/guides/choosing-camera-lenses"'));assert(!lensHtml.includes('Sony FX3 Body'));
 globalThis.fixtureHireReadFails=true;
 try {
  for (const [parameters, retry, listing] of [[props('camera-one'),'/hire/camera-hire-london?after=camera-one','second-camera'],[lensProps,'/hire/lens-hire-london','lens-fixture']]) {
   const partial=await renderCategory(parameters);
   assert.match(partial,/couldn.t load rental prices/i, 'Hire comparison distinguishes a price outage from an empty catalogue');
   assert(partial.includes(`href="${retry}"`), 'Price retry preserves the current department page');
   assert(partial.includes(`href="/gear/${listing}"`), 'The independent listing directory stays available');
  }
 } finally { delete globalThis.fixtureHireReadFails; }


 const invalidHtml=await renderCategory(props('invalid/token'));assert(invalidHtml.includes('That camera page does not exist'));assert.equal((await category.generateMetadata(props('invalid/token'))).alternates.canonical,'/hire/camera-hire-london');
 const cssDirs=[root+'/.next/static/css',root+'/.next/static/chunks'];
 const sharedCss=cssDirs.flatMap(dir=>fs.existsSync(dir)?fs.readdirSync(dir).filter(name=>name.endsWith('.css')).map(name=>fs.readFileSync(dir+'/'+name,'utf8')):[]).join('\n');
 const cameraCss=require('lightningcss').transform({filename:'CameraHirePage.css',code:fs.readFileSync(path.join(root,'src/components/CameraHirePage.module.css')),cssModules:{pattern:'[name]_[local]'}}).code.toString();
 const bundledCss=fs.readdirSync(dir).filter(name=>name.endsWith('.css')).map(name=>fs.readFileSync(path.join(dir,name),'utf8')).join('\n');
 const css=sharedCss+'\n'+cameraCss+'\n'+bundledCss;
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body style="background:#09090b;color:white">${req.url==='/empty'?emptyHtml:req.url==='/category'?first:req.url==='/lens'?lensHtml:req.url==='/unavailable'?unavailable:html}</body></html>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try {
  browser = await connect('about:blank');
  await browser.cmd('Page.enable');
  await browser.cmd('Runtime.enable');
  await browser.cmd('Page.bringToFront');
  const until = async (expression) => {
   for (let count = 0; count < 60; count++) {
    if (await browser.evaluate(expression)) return;
    await wait(50);
   }
   assert.fail(`Missing FX3 hire page state: ${expression}; ${await browser.evaluate('document.body?.innerText.slice(0, 250)')}`);
  };
  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await browser.cmd('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
  await until(`document.querySelector('h1')?.textContent.includes('Sony FX3 hire in London')`);
  const desktop = await browser.cmd('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('/tmp/dbc-fx3-hire-desktop.png', Buffer.from(desktop.data, 'base64'));

  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await wait(200);
  assert(await browser.evaluate('document.body.scrollWidth <= document.documentElement.clientWidth'));
  const fx3Mobile = await browser.cmd('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('/tmp/dbc-fx3-hire-mobile.png', Buffer.from(fx3Mobile.data, 'base64'));

  await browser.cmd('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/category' });
  await until(`document.getElementById('before-you-book')?.textContent.includes('right kit')`);
  for (const width of [320, 390, 768, 1440]) {
   const mobile = width < 768;
   await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile });
   await wait(120);
   const metrics = await browser.evaluate(`(() => {
    const root = document.querySelector('main'), hero = root.querySelector('header');
    return {
     width: innerWidth,
     scrollWidth: document.documentElement.scrollWidth,
     heroColumns: getComputedStyle(hero).gridTemplateColumns,
     heroHeight: hero.getBoundingClientRect().height,
     headingSize: getComputedStyle(hero.querySelector('h1')).fontSize,
     mainBackground: getComputedStyle(root).backgroundColor,
     offerColumns: getComputedStyle(root.querySelector('[aria-label="Featured camera kits"]')).gridTemplateColumns.split(' ').length,
     fallbackCount: root.querySelectorAll('[class*="cardFallback"]').length,
    };
   })()`);
   assert(metrics.scrollWidth <= width, `Camera hire page has no horizontal overflow at ${width}px: ${JSON.stringify(metrics)}`);
   assert.equal(metrics.mainBackground, 'rgb(9, 10, 11)', `Camera hire CSS loads at ${width}px`);
   assert.equal(metrics.offerColumns, width <= 600 ? 1 : 2, `Sparse camera offers use the correct responsive column count at ${width}px`);
   assert.equal(metrics.fallbackCount, 2, `Both no-photo offers use custom artwork at ${width}px`);
   const heroShot = await browser.cmd('Page.captureScreenshot', { format: 'png' });
   fs.writeFileSync(`/tmp/dbc-camera-hire-${width}.png`, Buffer.from(heroShot.data, 'base64'));
  }

  await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await browser.evaluate(`document.getElementById('before-you-book').scrollIntoView()`);
  await wait(300);
  const categoryShot = await browser.cmd('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync('/tmp/dbc-camera-hire-mobile.png', Buffer.from(categoryShot.data, 'base64'));

  await browser.cmd('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/lens' });
  await until(`document.body?.textContent.includes('Compare lens rental options')`);
  for (const width of [390, 1440]) {
   await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
   await wait(120);
   assert(await browser.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth'), `Lens category stays within ${width}px`);
   const lensShot = await browser.cmd('Page.captureScreenshot', { format: 'png' });
   fs.writeFileSync(`/tmp/dbc-lens-hire-${width}.png`, Buffer.from(lensShot.data, 'base64'));
  }

  await browser.cmd('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/empty' });
  await until(`document.body?.textContent.includes('There are no more cameras on this page')`);
  assert(await browser.evaluate('document.body.scrollWidth <= document.documentElement.clientWidth'));
  await browser.cmd('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/unavailable' });
  const recovery = `document.querySelector('a[href="/hire/sony-fx3-hire-london"]')`;
  for (let attempt=0;attempt<80&&!await browser.evaluate(`!!${recovery}`);attempt++) await wait(50);
  assert.equal(await browser.evaluate(`${recovery}?.textContent.trim()`),'Retry catalogue');
  console.log('PASS rendered FX3, camera and lens pages: links, rates, minimum period, pagination, camera widths 320/390/768/1440, lens widths 390/1440. Synthetic data.');
 }
 finally{if(browser){browser.close();await fetch((process.env.DBC_CDP_URL||'http://localhost:9224')+'/json/close/'+browser.tabId,{signal:AbortSignal.timeout(2000)}).catch(()=>{});}server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1});
