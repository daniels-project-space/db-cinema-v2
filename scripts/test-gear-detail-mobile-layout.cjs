const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {spawn}=require('node:child_process'),root=path.resolve(__dirname,'..'),rootRequire=require('node:module').createRequire(path.join(root,'package.json'));
const esbuild=rootRequire('esbuild'),postcss=rootRequire('postcss');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const rentalProductJsonLd=require('./lib/rentalTestHarness.cjs').load('shared/rentalProductJsonLd.ts').rentalProductJsonLd;
const listing={_id:'fixture-arri',slug:'arri-alexa-mini-lf',title:'ARRI Alexa Mini LF cinema camera',category:'Cameras',heroImage:'/arri-deconstruct-poster.jpg',gallery:['/arri-deconstruct-poster.jpg','/arri-deconstruct-poster.jpg'],pricing:{daily:240,tiers:[{days:3,perDay:210,label:'3 days'},{days:7,perDay:180,label:'7 days'}]},depositAmount:0,minimumRentalDays:1,unavailableDates:[],description:'A compact professional cinema camera for documentary, commercial and narrative shoots across London.',bookable:true,demandScore:20,knowledge:{features:['Large format sensor','ProRes and raw capture','Fast on-set configuration'],bestFor:['Narrative','Commercial'],tips:['Check media and batteries before collection']}};
const marketingImage='/images/home/maintained-cinema-gear-20261028.webp';
if (process.env.DBC_GEAR_GALLERY_TRACK_ONLY==='1') listing.gallery=[listing.heroImage,marketingImage,listing.heroImage,marketingImage,listing.heroImage,marketingImage,listing.heroImage,marketingImage];
const marketingListing={...listing,_id:'fixture-red',slug:'red-komodo-6k',title:'RED KOMODO 6K cinema camera',heroImage:marketingImage,gallery:[marketingImage,marketingImage],marketingOnly:true,bookable:false};
const stubs={
 '@/components/SiteHeader':`export function SiteHeader(){return <header className="sticky top-0 z-30 flex h-12 items-center border-b border-white/10 bg-black px-4 text-sm text-white">DB CINEMA <span className="ml-3 text-white/45">Gear · How it works</span></header>}`,
 '@/components/Recommendations':`export function Recommendations(){return null}`,
 '@/components/booking/RentalContentsList':`export function RentalContentsList(){return <div className="mt-5 rounded-xl border border-white/10 p-3 text-xs text-white/55">Included: body, top handle, charger and media case</div>}`,
 '@/components/gaffer/GafferFocus':`export function useGafferFocus(){return{focusedId:null}}`,
 '@/components/SmartImage':`export function SmartImage({src,alt='',className='',imgClassName=''}){return <div className={className}><img src={src||'/arri-deconstruct-poster.jpg'} alt={alt} className={'h-full w-full object-contain '+imgClassName}/></div>}`,
 '@/components/icons':`export const IconCheck=({className=''})=><span className={className} aria-hidden="true">✓</span>;export const IconChevronLeft=({className=''})=><span className={className} aria-hidden="true">‹</span>;export const IconChevronRight=({className=''})=><span className={className} aria-hidden="true">›</span>;export const IconX=({className=''})=><span className={className} aria-hidden="true">×</span>;`,
 '@/components/account/AccountProvider':`export function useAccount(){return{token:null,me:null}}`,
 '@/components/cart/CartProvider':`export function useCart(){return{items:[],add:()=>{window.__added=true},addAsync:async item=>{window.__added=true;window.__addedItem=item;return true},addManyAsync:async()=>{window.__added=true;return true},remove:()=>{}}}`,
 './useCalendarStock':`export function useCalendarStock(){return{ready:true,error:null,unavailable:new Set(),partial:new Set(),retry:async()=>{}}}`,
 'next/link':`export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
};
(async()=>{
 const escaped=s=>s.replace(/[.*+?^${}()|[\\]\\]/g,'\\$&');
 const plugin={name:'synthetic-gear-detail',setup(build){
  build.onResolve({filter:/^convex\/react$/},()=>({path:'convex-react',namespace:'fixture'}));build.onLoad({filter:/^convex-react$/,namespace:'fixture'},()=>({loader:'js',contents:`export const useQuery=(ref,args)=>window.__query(ref,args);export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>[key,window.__query(query,args)]));export const useMutation=()=>async()=>null;export const useAction=()=>async()=>null;export const useConvex=()=>({query:async(ref,args)=>window.__query(ref,args)});`}));
  build.onResolve({filter:/^convex\/server$/},()=>({path:'convex-server',namespace:'fixture'}));build.onLoad({filter:/^convex-server$/,namespace:'fixture'},()=>({loader:'js',contents:`export const getFunctionName=ref=>String(ref);`}));
  build.onResolve({filter:/^@cvx\/_generated\/api$/},()=>({path:'api',namespace:'fixture'}));build.onLoad({filter:/^api$/,namespace:'fixture'},()=>({loader:'js',contents:`export const api=new Proxy({}, {get:(_,ns)=>new Proxy({}, {get:(_,name)=>String(ns)+'.'+String(name)})});`}));
  build.onResolve({filter:/^next\/link$/},()=>({path:'next-link',namespace:'fixture'}));build.onLoad({filter:/^next-link$/,namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents:stubs['next/link']}));
  for(const [spec,contents] of Object.entries(stubs))if(spec!=='next/link')build.onResolve({filter:new RegExp('^'+escaped(spec)+'$')},()=>({path:spec,namespace:'fixture'})),build.onLoad({filter:new RegExp('^'+escaped(spec)+'$'),namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents}));
 }};
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-gear-detail-'));
 const bundle=await esbuild.build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import GearDetailClient from './src/app/gear/[slug]/GearDetailClient';const failed=location.search.includes('fail-server');const read=window.__query;window.__query=(ref,args)=>failed&&ref==='catalog.getListingBySlug'&&!args?.readAttempt?undefined:read(ref,args);createRoot(document.getElementById('root')).render(<GearDetailClient slug={window.fixtureListing.slug} initialListing={failed?undefined:window.fixtureListing} initialReadFailed={failed}/>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:path.join(temp,'bundle'),platform:'browser',format:'iife',jsx:'automatic',loader:{'.module.css':'local-css'},tsconfig:path.join(root,'tsconfig.json'),define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},plugins:[plugin]});
 const js=bundle.outputFiles.find(x=>x.path.endsWith('.js')).text;
 const css=await postcss([rootRequire('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js)}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(css.css)}if(req.url==='/arri-deconstruct-poster.jpg'){res.setHeader('content-type','image/jpeg');return res.end(fs.readFileSync(path.join(root,'public/arri-deconstruct-poster.jpg')))}if(req.url===marketingImage){res.setHeader('content-type','image/webp');return fs.createReadStream(path.join(root,'public',marketingImage.slice(1))).pipe(res)}res.setHeader('content-type','text/html');const fixture=req.url.startsWith('/marketing')?marketingListing:listing;const jsonLd=JSON.stringify(rentalProductJsonLd(fixture,'https://dbcinemarentals.com')).replace(/</g,'\\u003c');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/style.css"><style>html,body{margin:0;background:#09090a;color:#eee}*{box-sizing:border-box}</style><div id="root"></div><script type="application/ld+json">${jsonLd}</script><script>window.fixtureListing=${JSON.stringify(fixture)};window.__query=(ref,args)=>ref==='catalog.getListingBySlug'?(location.search.includes('fail-live')&&!args.readAttempt?new Error('Private listing failure'):window.fixtureListing):ref==='reviews.stats'?(location.search.includes('fail-live')?new Error('Private ratings failure'):{average:4.73,count:34}):ref==='settings.get'?{setupIntentSecurityEnabled:true}:ref==='availability.forCartLines'?{lines:[{ok:true,available:1}],grouped:{}}:undefined</script><script src="/bundle.js"></script>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=path.join(temp,'chrome');const chrome=spawn(process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let browser;
 try{let port;for(let n=0;n<100&&!port;n++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0]}catch{await wait(80)}}if(!port)throw Error('Chromium CDP failed');process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;const s=fs.readFileSync(path.join(root,'scripts/test-membership-browser.cjs'),'utf8');const connect=new Function('require',s.slice(0,s.indexOf('const { ConvexHttpClient'))+';return connect;')(require);browser=await connect('about:blank');await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});for(let n=0;n<100&&!await browser.evaluate(`!!document.querySelector('[data-listing-id] h1')`);n++)await wait(60);const out='/tmp/dbc-mobile-product-detail';fs.mkdirSync(out,{recursive:true});
  if(process.env.DBC_GEAR_GALLERY_TRACK_ONLY==='1'){
    for(const width of [320,390,768]){
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:620,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
      const gallery='[data-testid="product-photo-gallery"]';
      for(let i=0;i<60&&!await browser.evaluate(`!!document.querySelector(${JSON.stringify(gallery)})`);i++)await wait(50);
      await browser.evaluate(`document.querySelector(${JSON.stringify(gallery)}).scrollIntoView({block:'start',behavior:'instant'})`);
      for(let photo=0;photo<7;photo++) await browser.evaluate(`document.querySelector('[aria-label="Next product photo"]').click()`);
      await wait(150);
      const state=()=>browser.evaluate(`(()=>{
        const selected=document.querySelector('[aria-label="Photo 8 of 8"]'),rail=selected.parentElement;
        const box=selected.getBoundingClientRect(),bounds=rail.getBoundingClientRect();
        return {photo:selected.getAttribute('aria-pressed'),thumbVisible:box.left>=bounds.left-1&&box.right<=bounds.right+1,
          scrollLeft:rail.scrollLeft,image:document.querySelector(${JSON.stringify(gallery)}+' img').getAttribute('src')};
      })()`);
      const nextState=await state();
      fs.writeFileSync(path.join(out,`gallery-track-${process.env.DBC_GALLERY_CAPTURE||'after'}-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert.equal(nextState.photo,'true');
      assert(nextState.thumbVisible&&nextState.scrollLeft>0,JSON.stringify(nextState));
      assert.equal(nextState.image,marketingImage);
      await browser.evaluate(`document.querySelector('[aria-label="Next product photo"]').click()`);
      await wait(80);
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Photo 1 of 8"]').parentElement.scrollLeft`),0,"Wrapping to photo one brings the first thumbnail back into view");
    }
    console.log("PASS selected gear gallery thumbnail remains visible through next and wrap at 320/390/768px.");
    return;
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const linkedStart = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const futureEnd = new Date(Date.now() + 16 * 86400000).toISOString().slice(0, 10);
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/marketing?fail-server=1&start=${linkedStart}&end=${futureEnd}`});
  const retry=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry listing')`;
  for(let n=0;n<100&&!await browser.evaluate(`!!(${retry})`);n++)await wait(30);
  assert(await browser.evaluate(`!!(${retry}) && [...document.querySelectorAll('main a[href="/contact"]')].some(link=>link.textContent==='Ask about this gear')`), 'The failed server read offers immediate retry and contact while the live result is pending');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`),false);
  await browser.evaluate(`(${retry}).click()`);
  for(let n=0;n<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`);n++)await wait(30);
  assert.match(await browser.evaluate(`document.querySelector('h1')?.textContent`),/RED KOMODO/,'Retry from a failed server read restores the same listing');
  assert((await browser.evaluate('document.body.innerText')).includes(`${linkedStart} → ${futureEnd}`),'Dates from the saved link survive the failed read and retry');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/marketing?start=2020-02-01&end=2020-02-02`});
  for(let n=0;n<100&&!await browser.evaluate(`document.querySelector('h1')?.textContent.includes('RED KOMODO') && location.search.includes('2020-02-01')`);n++)await wait(30);
  assert.match(await browser.evaluate(`document.querySelector('#rental-booking-panel')?.innerText`),/Tap your start date/,'An old saved link opens the current calendar without preselecting expired dates');
  assert.match(await browser.evaluate(`document.querySelector('#rental-booking-panel [role="status"]')?.innerText`),/dates in this link have passed/i);
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/marketing?fail-live=1`});
  for(let n=0;n<100&&!await browser.evaluate(`!!(${retry})`);n++)await wait(60);
  assert.match(await browser.evaluate(`document.querySelector('h1')?.textContent`),/RED KOMODO/,'The cached product stays visible during a failed live read');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`),false,'The retry state prevents interaction with stale booking controls');
  assert.doesNotMatch(await browser.evaluate('document.body.innerText'),/Private .* failure/);
  await browser.evaluate(`(${retry}).click()`);
  for(let n=0;n<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`);n++)await wait(60);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`),true,'Retry restores booking controls for the same listing');
  for(const [width,height] of [[390,844],[1440,900]]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/marketing`});
    for(let n=0;n<100&&!await browser.evaluate(`document.querySelector('[data-listing-id] h1')?.innerText.includes('RED KOMODO')`);n++)await wait(60);
    await wait(900);
    const marketing=await browser.evaluate(`(()=>{const panel=document.querySelector('#rental-booking-panel'),dock=document.querySelector('[data-testid="mobile-booking-jump-bar"]'),image=document.querySelector('[data-listing-id] .spot.gradient-border img'),product=JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];return{title:document.querySelector('[data-listing-id] h1')?.innerText,availability:panel?.innerText,calendarDays:document.querySelectorAll('[data-testid="calendar-day"]').length,addAction:document.querySelector('[data-testid="booking-add-to-kit"]')?.innerText||null,dockVisible:!!dock&&getComputedStyle(dock).display!=='none',dockText:dock?.innerText,registerButton:[...panel.querySelectorAll('button')].some(button=>button.innerText.includes('Register interest')),imageLoaded:!!image&&image.complete&&image.naturalWidth>0,hasSchemaOffer:!!product.offers,scrollWidth:document.documentElement.scrollWidth}})()`);
    assert.match(marketing.title||'',/RED KOMODO/i,`The marketing-only RED listing detail is visible at ${width}px`);
    assert(marketing.calendarDays>0,`The listing offers date selection for live alternatives at ${width}px`);
    assert.doesNotMatch(marketing.availability||'',/Not available to rent|marketing only/i,`The product detail presents the interest item as an ordinary listing before it enters the basket at ${width}px`);
    assert.equal(marketing.addAction,'Choose rental dates',`The product detail retains the normal date-selection action at ${width}px`);
    assert.equal(marketing.dockVisible,width<1024,`The date-and-add shortcut is available on phones and hidden on desktop at ${width}px`);
    if(width<1024) assert.match(marketing.dockText||'',/From\s+£[\d.]+\s*\/day[\s\S]*Choose dates/i,`The mobile shortcut uses the ordinary rental presentation before basket validation at ${width}px`);
    assert.equal(marketing.registerButton,false,`There is no register-interest detour at ${width}px`);
    assert.equal(marketing.imageLoaded,true,`The actual listing image loads at ${width}px`);
    assert.equal(marketing.hasSchemaOffer,false,`Marketing listings do not publish product offers at ${width}px`);
    assert(marketing.scrollWidth<=width,`The listing has no horizontal overflow at ${width}px`);
    assert.doesNotMatch(await browser.evaluate('document.body.innerText'),/marketing only|register interest/i);
    assert.doesNotMatch(marketing.availability||'',/marketing only|not available to book|unavailable dates can still be added as requests/i,`Internal inventory labels do not reach the renter at ${width}px`);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`),true,`The detail page exposes the normal add-to-kit control at ${width}px`);
    if(width===390){
      await browser.evaluate(`document.querySelector('[data-testid="calendar-next-month"]')?.click()`);
      await wait(100);
      await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not([disabled])')[0]?.click()`);
      await wait(60);
      await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not([disabled])')[1]?.click()`);
      await wait(100);
      const request=await browser.evaluate(`(()=>{const add=document.querySelector('[data-testid="booking-add-to-kit"]');return{text:add?.innerText.trim(),enabled:!!add&&!add.disabled}})()`);
      assert.equal(request.text,'Add to kit','Selecting dates adds the interest item to the basket through the normal action');
      assert.equal(request.enabled,true,'Demand requests can be added without an availability hold');
      await browser.evaluate(`document.querySelector('[data-testid="booking-add-to-kit"]')?.click()`);
      for(let n=0;n<40&&!await browser.evaluate('!!window.__addedItem');n++)await wait(30);
      const added=await browser.evaluate(`window.__addedItem`);
      assert.equal(added?.marketingOnly,true,'The cart receives the demand-only flag so the basket can block payment until replaced');
      assert.equal(added?.listingId,marketingListing._id,'The exact requested listing is preserved in the basket');
      assert(added?.start && added?.end,'The requested date range is preserved for demand tracking');
    }
    fs.writeFileSync(path.join(out,`detail-${width}-marketing-only.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    console.log(`MARKETING DETAIL ${width}px ${JSON.stringify({...marketing,availability:marketing.availability?.replace(/\s+/g,' ').trim()})}`);
  }
  const future = new Date(Date.now() + 21 * 86400000);
  const end = new Date(future.getTime() + 86400000);
  const toDate = value => value.toISOString().slice(0,10);
  const linkedDates = { start: toDate(future), end: toDate(end) };
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/marketing?${new URLSearchParams(linkedDates)}#rental-booking-panel`});
  for(let n=0;n<100&&!await browser.evaluate(`document.querySelector('[data-testid="booking-add-to-kit"]')?.innerText.trim()==='Add to kit'`);n++)await wait(60);
  await browser.evaluate(`document.querySelector('[data-testid="booking-add-to-kit"]')?.click()`);
  for(let n=0;n<60&&!await browser.evaluate('!!window.__addedItem');n++)await wait(30);
  const datedItem=await browser.evaluate('window.__addedItem');
  assert.deepEqual({start:datedItem?.start,end:datedItem?.end},linkedDates,'A booking-panel URL populates the exact linked dates before adding');
  assert(!datedItem.pickupTime&&!datedItem.returnTime,'The destination leaves exact times for checkout');
  if(process.env.TEST_MARKETING_ONLY==='1'){console.log(`Marketing-only screenshots: ${out}`);return}
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
  await wait(180);
  for(const [width,height] of [[320,640],[390,844],[430,932],[768,900],[1024,900],[1440,900]]){
    if(width!==320){await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});await wait(180)}
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
    await browser.evaluate('window.scrollTo(0,0)');await wait(900);
    for(let n=0;n<80&&!await browser.evaluate(`(() => {const image=document.querySelector('[data-listing-id] .spot.gradient-border img');return image?.complete&&image.naturalWidth>0})()`);n++)await wait(50);
    const metrics=await browser.evaluate(`(()=>{const rect=s=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,display:getComputedStyle(e).display}};const hero=document.querySelector('[data-listing-id] .spot.gradient-border img'),main=document.querySelector('main[data-listing-id]'),product=JSON.parse(document.querySelector('script[type="application/ld+json"]').textContent)['@graph'][0];return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,title:rect('h1'),gallery:rect('[data-listing-id] .spot.gradient-border'),share:rect('[data-testid="listing-share-button"]'),imageLoaded:!!hero&&hero.complete&&hero.naturalWidth>0,booking:rect('#rental-booking-panel'),mobileBar:rect('[data-testid="mobile-booking-jump-bar"]'),barVisible:!!document.querySelector('[data-testid="mobile-booking-jump-bar"]')&&getComputedStyle(document.querySelector('[data-testid="mobile-booking-jump-bar"]')).display!=='none',bottomPadding:parseFloat(getComputedStyle(main).paddingBottom),productSchema:{sku:product.sku,brand:product.brand?.name,availability:product.offers?.availability,price:product.offers?.price}}})()`);
    assert(metrics.scrollWidth<=width,`No horizontal overflow at ${width}px: ${JSON.stringify(metrics)}`);
    assert.equal(metrics.bottomPadding,width<1024?64:40,`Keep only the fixed dock clearance on phones/tablets and normal page padding on desktop at ${width}px: ${JSON.stringify(metrics)}`);
    assert(metrics.imageLoaded,`The actual listing image loads at ${width}px`);
    assert.deepEqual(metrics.productSchema,{sku:listing.slug,brand:'ARRI',availability:'https://schema.org/LimitedAvailability',price:listing.pricing.daily},`The rendered product JSON-LD remains valid and consistent at ${width}px`);
    assert(metrics.share&&metrics.share.height>=44,`The listing share action has a 44px touch target at ${width}px: ${JSON.stringify(metrics.share)}`);
    if(width<1024){assert(metrics.barVisible,`The mobile booking shortcut remains available at ${width}px`);assert(metrics.title.bottom<=metrics.mobileBar.top,`The sticky booking bar does not cover the product title at ${width}px: ${JSON.stringify(metrics)}`);}
    else assert.equal(metrics.barVisible,false,'Desktop uses the booking panel without a mobile sticky bar');
    const shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(out,`detail-${width}x${height}-top.png`),Buffer.from(shot.data,'base64'));
    if(width<768){
      await browser.evaluate(`document.querySelector('[data-testid="mobile-booking-jump"]')?.click()`);await wait(500);
      const targets=await browser.evaluate(`(()=>{const rect=e=>{const r=e.getBoundingClientRect();return{width:r.width,height:r.height,left:r.left,right:r.right}};return{days:[...document.querySelectorAll('[data-testid="calendar-day"]')].map(rect),previous:rect(document.querySelector('[data-testid="calendar-previous-month"]')),next:rect(document.querySelector('[data-testid="calendar-next-month"]')),scrollWidth:document.documentElement.scrollWidth}})()`);
      assert(targets.days.length>0&&targets.days.every(r=>r.width>=36&&r.height>=44&&r.left>=0&&r.right<=width),`The seven calendar columns fit fully on screen with 44px-high touch targets at ${width}px: ${JSON.stringify(targets)}`);
      assert(targets.previous.width>=44&&targets.previous.height>=44&&targets.next.width>=44&&targets.next.height>=44,`Phone month controls are at least 44×44px at ${width}px: ${JSON.stringify(targets)}`);
      assert(targets.scrollWidth<=width,`Expanded date targets do not cause horizontal overflow at ${width}px: ${JSON.stringify(targets)}`);
      const calendarShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
      fs.writeFileSync(path.join(out,`detail-${width}x${height}-calendar.png`),Buffer.from(calendarShot.data,'base64'));
      console.log(`CALENDAR TARGETS ${width}px ${JSON.stringify({day:targets.days[0],previous:targets.previous,next:targets.next,scrollWidth:targets.scrollWidth})}`);
    }
    console.log(`DETAIL ${width}px ${JSON.stringify(metrics)}`);
  }
  for(const [width,height] of [[320,640],[390,844],[430,932],[768,900],[1024,900],[1440,900]]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<768});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
    for(let n=0;n<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="booking-add-to-kit"]')`);n++)await wait(60);
    await browser.evaluate(`document.documentElement.style.scrollBehavior='auto';window.scrollTo(0,document.documentElement.scrollHeight)`);await wait(900);
    const bottom=await browser.evaluate(`(()=>{const main=document.querySelector('main[data-listing-id]'),add=document.querySelector('[data-testid="booking-add-to-kit"]'),bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]'),rect=e=>{const r=e?.getBoundingClientRect();return r&&{top:r.top,bottom:r.bottom}};return{width:innerWidth,height:innerHeight,scrollY,scrollHeight:document.documentElement.scrollHeight,bottomPadding:parseFloat(getComputedStyle(main).paddingBottom),add:rect(add),bar:rect(bar),barVisible:!!bar&&getComputedStyle(bar).display!=='none',mainBottom:main.getBoundingClientRect().bottom}})()`);
    assert.equal(bottom.bottomPadding,width<1024?64:40,`End-of-page whitespace stays limited to the intended responsive clearance at ${width}px`);
    assert(!(bottom.barVisible&&bottom.add&&bottom.bar&&bottom.add.bottom>bottom.bar.top&&bottom.add.top<height),`The fixed booking dock does not cover the add action at the page end at ${width}px: ${JSON.stringify(bottom)}`);
    const tailShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(out,`detail-${width}x${height}-bottom.png`),Buffer.from(tailShot.data,'base64'));
    await browser.evaluate(`window.scrollTo(0,0)`);await wait(80);
    assert(await browser.evaluate('document.documentElement.scrollWidth')<=width,`Returning to the top keeps the viewport free of horizontal overflow at ${width}px`);
    console.log(`DETAIL BOTTOM ${width}px ${JSON.stringify(bottom)}`);
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:844,deviceScaleFactor:1,mobile:false});
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
  for(let n=0;n<100&&!await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]').length>=2`);n++)await wait(50);
  assert(await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]').length>=2`),'The default public listing finishes rendering its date calendar before the desktop price check');
  await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not(:disabled)')[0].click()`);await wait(50);
  await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not(:disabled)')[1].click()`);await wait(80);
  const desktopTerms=await browser.evaluate(`(()=>{const details=document.querySelector('[data-testid="desktop-security-details"]'),mobile=document.querySelector('[data-testid="mobile-security-details"]'),copy=details?.innerText.toLowerCase()||'';return{detailsVisible:!!details&&getComputedStyle(details).display!=='none',mobileHidden:!!mobile&&getComputedStyle(mobile).display==='none',hasConcisePolicy:copy.includes('see the rental security terms at checkout before you pay')&&!copy.includes('saved-card future-claim ceiling')}})()`);
  assert(desktopTerms.detailsVisible&&desktopTerms.mobileHidden&&desktopTerms.hasConcisePolicy,`At 1440px security details stay concise and the phone disclosure stays hidden: ${JSON.stringify(desktopTerms)}`);
  fs.writeFileSync(path.join(out,'detail-1440-selected-dates.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
  for(let n=0;n<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="mobile-gaffer-trigger"]')`);n++)await wait(50);
  assert(await browser.evaluate(`!!document.querySelector('[data-testid="mobile-gaffer-trigger"]')`),'The mobile Gaffer control renders after client hydration');
  const gafferPrompt=await browser.evaluate(`(()=>{let detail=null;window.addEventListener('dbc:open-gaffer-chat',event=>{detail=event.detail},{once:true});document.querySelector('[data-testid="mobile-gaffer-trigger"]')?.click();return detail})()`);
  assert.equal(gafferPrompt?.prompt,`Tell me about ${listing.title}`,'The Gaffer control in the mobile booking bar opens a prompt for the current listing');
  await browser.evaluate(`document.querySelector('[data-testid="mobile-booking-jump"]')?.click()`);await wait(800);
  const jump=await browser.evaluate(`(()=>{const panel=document.querySelector('#rental-booking-panel'),bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]');const rect=panel?.getBoundingClientRect();return{focused:document.activeElement===panel,top:rect?.top,bottom:rect?.bottom,barVisible:!!bar&&getComputedStyle(bar).display!=='none'}})()`);
  assert(jump.focused&&jump.top<844&&jump.bottom>0&&jump.barVisible,`The sticky button scrolls to the date panel and stays available while its Add to kit action is below the fold: ${JSON.stringify(jump)}`);
  fs.writeFileSync(path.join(out,'detail-390-booking-panel.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  console.log(`BOOKING JUMP ${JSON.stringify(jump)}`);
  const selectableDays=await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not(:disabled)').length`);
  assert(selectableDays>=2,`The synthetic calendar exposes two selectable rental days: ${selectableDays}`);
  await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not(:disabled)')[0].click()`);await wait(50);
  await browser.evaluate(`document.querySelectorAll('[data-testid="calendar-day"]:not(:disabled)')[1].click()`);await wait(80);
  const selected=await browser.evaluate(`(()=>{const panel=document.querySelector('#rental-booking-panel'),add=panel.querySelector('[data-testid="booking-add-to-kit"]'),card=add?.closest('.spot.gradient-border'),priceText=card?.innerText||'',bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]'),rect=e=>{const r=e?.getBoundingClientRect();return r&&{top:r.top,bottom:r.bottom,height:r.height}};return{width:innerWidth,scrollY,viewportHeight:innerHeight,panel:rect(panel),priceCard:rect(card),add:rect(add),addEnabled:!!add&&!add.disabled,priceVisible:!!card?.querySelector('[data-testid="booking-rental-total"]'),securitySummary:panel.querySelector('details summary')?.innerText,stickyAction:bar?.querySelector('[data-testid="mobile-booking-jump"]')?.innerText,barVisible:!!bar&&getComputedStyle(bar).display!=='none',rentalTotal:(priceText.match(/£\\d+/g)||[]).slice(0,3)}})()`);
  assert(selected.addEnabled&&selected.priceVisible,`Selecting dates reveals a price and an enabled Add to kit action without removing the date controls: ${JSON.stringify(selected)}`);
  assert(selected.barVisible&&selected.stickyAction==='Review price & add',`The mobile booking shortcut stays available until the primary action is safely in view: ${JSON.stringify(selected)}`);
  assert(selected.securitySummary?.includes('Rental security'),`The renter sees a short security label: ${JSON.stringify(selected)}`);
  const mobileTerms=await browser.evaluate(`(()=>{const details=document.querySelector('[data-testid="mobile-security-details"]'),desktop=document.querySelector('[data-testid="desktop-security-details"]');details.open=true;const copy=details.innerText.toLowerCase(),result={detailsVisible:getComputedStyle(details).display!=='none',desktopHidden:getComputedStyle(desktop).display==='none',conciseCopy:copy.includes('see the rental security terms at checkout before you pay')&&!copy.includes('saved-card future-claim ceiling')&&!copy.includes('stripe saves your card')};details.open=false;return result})()`);
  assert(mobileTerms.detailsVisible&&mobileTerms.desktopHidden&&mobileTerms.conciseCopy,`The phone disclosure uses concise copy and leaves full legal terms for checkout: ${JSON.stringify(mobileTerms)}`);
  fs.writeFileSync(path.join(out,'detail-390-selected-dates.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  console.log(`SELECTED DATES ${JSON.stringify(selected)}`);
  await browser.evaluate(`document.querySelector('[data-testid="mobile-booking-jump"]')?.click()`);await wait(600);
  const actionView=await browser.evaluate(`JSON.stringify((()=>{const add=document.querySelector('#rental-booking-panel [data-testid=booking-add-to-kit]'),bar=document.querySelector('[data-testid="mobile-booking-jump-bar"]'),r=add.getBoundingClientRect();return{focused:document.activeElement===add,top:r.top,bottom:r.bottom,visibleBottom:innerHeight-72,barVisible:!!bar&&getComputedStyle(bar).display!=='none'}})())`).then(JSON.parse);
  assert(actionView.focused&&actionView.top>=0&&actionView.bottom<=actionView.visibleBottom&&!actionView.barVisible,`Review price & add scrolls to and focuses the enabled action, then clears the shortcut only when safe: ${JSON.stringify(actionView)}`);
  fs.writeFileSync(path.join(out,'detail-390-add-visible.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  const added=await browser.evaluate(`(()=>{const add=[...document.querySelectorAll('#rental-booking-panel button')].find(b=>['Add to kit','Add request to kit'].includes(b.textContent.trim()));if(!add)return{error:'Add to kit action missing'};const enabled=!add.disabled;if(enabled)add.click();return{enabled,clicked:enabled,text:add.textContent.trim()}})()`);
  assert(added.enabled&&added.clicked&&added.text==='Add to kit',`Selecting available dates enables the normal add-to-kit action in the isolated fixture: ${JSON.stringify(added)}`);
  await wait(80);assert.equal(await browser.evaluate('window.__added===true'),true,'The add-to-kit action reaches the isolated cart callback; no network service is called');
  console.log(`ADD TO KIT ${JSON.stringify(added)}`);
  console.log(`Screenshots: ${out}`);
 }finally{if(browser){browser.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${browser.tabId}`).catch(()=>{})}if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
