const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const menuSource = fs.readFileSync(path.join(__dirname, 'test-mobile-site-menu-browser.cjs'), 'utf8');
const aliases = new Function(menuSource.slice(menuSource.indexOf('const aliases ='), menuSource.indexOf('const plugin =')) + ';return aliases;')();
const membershipSource = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', membershipSource.slice(0, membershipSource.indexOf('const { ConvexHttpClient')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
aliases.set('next/navigation', `export function usePathname(){return window.fixture.path};export function useRouter(){return{push(){},replace(){},prefetch(){}}}`);
// Header now carries the gear search pill; give its imports fixture stubs.
for(const [name,fn,body] of [['convex/react','useQueries','export function useQueries(){return {}}'],['@/components/icons','IconSearch','export function IconSearch(){return null}']]){const current=aliases.get(name)??'';if(!current.includes('function '+fn+'('))aliases.set(name,current+';'+body);}
aliases.set('@/components/HeaderGearSearch', `export function HeaderGearSearch(){return <div data-testid="header-search-pill" className="flex h-11 shrink-0 items-center gap-0.5 rounded-full border border-white/10 p-0.5 sm:p-1"><button type="button" aria-label="Search gear" className="flex h-9 min-w-9 items-center justify-center rounded-full px-2 max-[359px]:hidden lg:w-40" /><a href="/gear" className="flex h-9 items-center rounded-full px-2.5 text-xs sm:px-3">All gear</a></div>}`);
aliases.set('@/components/cart/CartProvider', `export function useCart(){return{count:window.fixture.items.length,items:window.fixture.items,hydrated:true,open(){}}}`);
aliases.set('@/components/account/AccountProvider', `export function useAccount(){return{me:window.fixture.account,token:window.fixture.account||window.fixture.pendingToken?'fixture-token':null,loading:false,signOut(){}}}`);
const plugin = {name:'header-fixture',setup(build){for(const [specifier] of aliases){const escaped=specifier.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');build.onResolve({filter:new RegExp('^'+escaped+'$')},()=>({path:specifier,namespace:'fixture'}));}build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:aliases.get(args.path)}));}};
(async()=>{
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{SiteHeader}from './src/components/SiteHeader';import{ManagementShell}from './src/components/management/ManagementShell';window.fixture={path:'/',items:[],account:null,role:null,avatar:null};const root=createRoot(document.getElementById('root'));window.renderFixture=()=>root.render(window.fixture.role?<ManagementShell role={window.fixture.role} avatarUrl={window.fixture.avatar} title="My rentals" name="Fixture Renter" actions={window.fixture.showActions?<div style={{display:"flex",alignItems:"center",gap:4}} data-testid="account-top-actions"><a href="/gear" aria-label="Browse gear">Gear</a><a href="/account#credits" data-testid="account-credit-shortcut">{window.fixture.credit||'£12.00'}</a><button type="button" aria-label="Notifications">Bell</button></div>:null} nav={[]} active="rentals" onNavigate={()=>{}}>Account fixture</ManagementShell>:<SiteHeader/>);window.renderFixture();`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,sourcefile:'fixture.tsx',loader:'tsx'},bundle:true,write:false,outdir:'/tmp/dbc-resume-header-bundle',platform:'browser',format:'iife',jsx:'automatic',tsconfig:path.join(root,'tsconfig.json'),plugins:[plugin],define:{'process.env.NODE_ENV':'"production"','process.env':'{}'}});
 const css=await require('postcss')([require('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const photoRequests={};const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=','base64');
 const server=http.createServer((req,res)=>{
  if(req.url?.startsWith('/avatar-')){photoRequests[req.url]=(photoRequests[req.url]??0)+1;res.setHeader('Cache-Control','no-store');if(req.url==='/avatar-fail.png'||(req.url==='/avatar-retry.png'&&photoRequests[req.url]===1)){res.statusCode=503;return res.end()}res.setHeader('Content-Type','image/png');return res.end(png)}
  if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles.find(file=>file.path.endsWith('.js')).text)}
  if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(css.css+'\n'+(bundle.outputFiles.find(file=>file.path.endsWith('.css'))?.text??''))}
  if(req.url==='/site-fonts.css'){res.setHeader('content-type','text/css');return res.end(fs.readFileSync(path.join(root,'src/app/fonts.css')))}
  if(/^\/fonts\/[\w.-]+\.woff2$/.test(req.url)){res.setHeader('content-type','font/woff2');return res.end(fs.readFileSync(path.join(root,'public',req.url)))}
  res.end('<!doctype html><title>DB Cinema Rentals header</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/site-fonts.css"><link rel="stylesheet" href="/style.css"><style>:root{--font-inter:Inter,sans-serif;--font-grotesk:"Space Grotesk",sans-serif}body{margin:0;background:#08090a;color:white;font-family:var(--font-inter)}</style><div id="root"></div><script src="/bundle.js"></script>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-resume-header-'));
 const browserPath=process.env.DBC_CHROME_PATH||process.env.CHROME_BIN||'/usr/bin/google-chrome';
 const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: browserPath })).chrome;
 let browser, launchError;
 chrome.on('error',error=>{launchError=error});
 const browserClosed=new Promise(resolve=>chrome.once('close',resolve));
 try{
  let port;for(let attempt=0;attempt<100&&!port;attempt++){if(launchError||chrome.exitCode!==null||chrome.signalCode!==null)break;try{port=global.__dbcLaunch0.port}catch{await wait(100)}}
  if(launchError)throw launchError;
  assert(port,`Browser did not start: ${browserPath} (${chrome.exitCode??chrome.signalCode??'timed out'})`);
  process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect('about:blank');await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}`});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.renderFixture');attempt++)await wait(50);
  const run=async expression=>{await browser.evaluate(expression);await wait(100)};
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false);
  await run(`fixture.items=[{listingId:'camera',start:'2026-12-01',end:'2026-12-02'}];fixture.path='/checkout';renderFixture()`);
  await run(`sessionStorage.setItem('dbc_checkout_draft_v1:guest',JSON.stringify({version:1,savedAt:Date.now(),fields:{email:'test@example.invalid'}}));fixture.path='/gear';renderFixture()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="continue-checkout"]')?.getAttribute('href')`),'/checkout');
  await run(`sessionStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:'cs_fixture_header',savedAt:Date.now(),basket:JSON.stringify({basket:JSON.stringify([['','camera','2026-12-01','2026-12-02','','','']]),membership:null,promo:null,scope:'guest'})}));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="continue-checkout"]')?.getAttribute('href')`),'/checkout/success?session_id=cs_fixture_header');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="continue-checkout"]')?.textContent.trim()`),'Check payment');
  await run(`const nearExpiry=JSON.parse(sessionStorage.getItem('dbc_checkout_payment_v1'));nearExpiry.savedAt=Date.now()-86400000+700;sessionStorage.setItem('dbc_checkout_payment_v1',JSON.stringify(nearExpiry));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="continue-checkout"]')?.textContent.trim()`),'Check payment');
  await wait(750);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="continue-checkout"]')?.getAttribute('href')`),'/checkout','An idle, expired payment link falls back to checkout without a page wake or navigation');
  await run(`sessionStorage.removeItem('dbc_checkout_payment_v1');window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="continue-checkout"]')?.getAttribute('href')`),'/checkout');
  await run(`window.resumeBeforePending=sessionStorage.getItem('dbc_checkout_resume_v1');fixture.pendingToken=true;renderFixture()`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false,'an unresolved token cannot expose a guest resume');
  await run(`fixture.path='/checkout';renderFixture()`);
  assert.equal(await browser.evaluate(`sessionStorage.getItem('dbc_checkout_resume_v1')===window.resumeBeforePending`),true,'an unresolved token cannot rewrite the guest marker');
  await run(`fixture.pendingToken=false;fixture.path='/gear';history.replaceState(null,'','/gear');renderFixture()`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),true,'the correct guest resume returns after the token clears');
  for(const width of [320,390,768,1024,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await wait(200);
   if(width>=768){
    const geometry=await browser.evaluate(`(()=>{const button=document.querySelector('[data-resume-placement="desktop-nav"]'),gear=document.querySelector('header a[href="/gear?cat=Packages"]'),brand=document.querySelector('header a[href="/"]'),partner=document.querySelector('header .f7-lockup'),rect=e=>e.getBoundingClientRect();return{adjacent:gear?.nextElementSibling===button,sameRow:!!button&&!!gear&&Math.abs((rect(button).top+rect(button).bottom-rect(gear).top-rect(gear).bottom)/2)<3,visible:!!button&&button.getClientRects().length>0,brandFits:Math.max(rect(brand).right,rect(partner).right)+4<=rect(gear).left,left:rect(button).left,right:rect(button).right,scroll:document.documentElement.scrollWidth}})()`);
    assert(geometry.adjacent&&geometry.sameRow&&geometry.visible&&geometry.brandFits&&geometry.left>=0&&geometry.right<=width&&geometry.scroll<=width,JSON.stringify({width,geometry}));
   }else{
    assert.equal(await browser.evaluate(`document.querySelector('[data-resume-placement="desktop-nav"]')?.getClientRects().length??0`),0,'The desktop resume link stays out of the phone header');
    const headerResume=await browser.evaluate(`(async()=>{
     await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('20px "Space Grotesk"')]);
     const header=document.querySelector('header'),menu=document.querySelector('[aria-label="Open menu"]');
     const link=header.querySelector('[data-resume-placement="mobile-header"]'),brand=header.querySelector('a[href="/"]');
     const rect=link?.getBoundingClientRect();
     return {title:document.title,route:location.pathname,menuOpen:menu.getAttribute('aria-expanded'),
      links:document.querySelectorAll('[data-testid="continue-checkout"]').length,href:link?.getAttribute('href'),
      left:rect?.left,right:rect?.right,height:rect?.height,scrollWidth:document.documentElement.scrollWidth,
      belowMenu:rect?.top>=menu.getBoundingClientRect().bottom,brand:brand.textContent.trim(),
      bodyFont:link&&getComputedStyle(link).fontFamily,titleFont:getComputedStyle(brand).fontFamily,
      loaded:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))]};
    })()`);
    assert(headerResume.title==='DB Cinema Rentals header'&&headerResume.route==='/gear'&&headerResume.brand.includes('CINEMA')&&headerResume.menuOpen==='false'&&headerResume.links===1&&headerResume.href==='/checkout'&&headerResume.left>=0&&headerResume.right<=width&&headerResume.height>=44&&headerResume.belowMenu&&headerResume.scrollWidth===width&&headerResume.bodyFont.includes('Inter')&&headerResume.titleFont.includes('Space Grotesk')&&headerResume.loaded.includes('Inter')&&headerResume.loaded.includes('Space Grotesk'),`Continue checkout is usable in the closed phone header at ${width}px: ${JSON.stringify(headerResume)}`);
    console.log(JSON.stringify({width,headerResume}));
    const headerShot=await browser.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-93-mobile-checkout-topbar-${width}.png`,Buffer.from(headerShot.data,'base64'));
    await browser.evaluate(`document.querySelector('[aria-label="Open menu"]').focus()`);
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert.equal(await browser.evaluate(`document.activeElement?.dataset.resumePlacement`),'mobile-header','Tab reaches the public resume link with the drawer closed');
    await run(`document.querySelector('[aria-label="Open menu"]').click()`);
    for(let attempt=0;attempt<30&&!await browser.evaluate(`!!document.querySelector('[data-resume-placement="mobile-menu"]')`);attempt++)await wait(50);
    await wait(650);
    const geometry=await browser.evaluate(`(()=>{const menu=document.querySelector('[data-testid="mobile-site-menu"]'),button=menu?.querySelector('[data-resume-placement="mobile-menu"]'),gear=menu?.querySelector('a[href="/gear"]'),rect=e=>e.getBoundingClientRect();return{adjacent:gear?.nextElementSibling===button,afterGear:!!button&&!!gear&&rect(button).top>=rect(gear).bottom,left:rect(button).left,right:rect(button).right,height:rect(button).height,scroll:document.documentElement.scrollWidth}})()`);
    assert(geometry.adjacent&&geometry.afterGear&&geometry.left>=0&&geometry.right<=width&&geometry.height>=56&&geometry.scroll<=width,JSON.stringify({width,geometry}));
    assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="continue-checkout"]').length`),1,'Opening the drawer replaces the header link with one drawer link');
   }
   const image=await browser.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-resume-header-${width}.png`,Buffer.from(image.data,'base64'));
   if(width<768) {
    await browser.evaluate(`document.querySelector('[data-mobile-menu-close]').click()`);
    await wait(350);
   }
  }
  await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  const resumeMotion=`(()=>{const link=document.querySelector('[data-testid="continue-checkout"]');const text=getComputedStyle(link);return {opacity:text.opacity,textAnimation:text.animationName,highlightAnimation:getComputedStyle(link,'::before').animationName}})()`;
  assert.deepEqual(await browser.evaluate(resumeMotion),{opacity:'1',textAnimation:'none',highlightAnimation:'pulse'},'Only the highlight pulses while the link text stays at full contrast');
  await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.deepEqual(await browser.evaluate(resumeMotion),{opacity:'1',textAnimation:'none',highlightAnimation:'none'});
  assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="continue-checkout"]')).animationName`),'none');
  await run(`document.querySelector('[data-testid="continue-checkout"]').focus()`);assert.equal(await browser.evaluate(`document.activeElement?.dataset.testid`),'continue-checkout');
  await run(`window.originalNow=Date.now;const initial=Date.now();Date.now=()=>initial+86400001;document.dispatchEvent(new Event('visibilitychange'))`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false,'the indicator expires on wake without a route or basket change');
  await run(`Date.now=window.originalNow;document.dispatchEvent(new Event('visibilitychange'))`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),true,'a valid resumed checkout becomes visible again when rechecked');
  await run(`window.savedGuestDraft=sessionStorage.getItem('dbc_checkout_draft_v1:guest');sessionStorage.removeItem('dbc_checkout_draft_v1:guest');window.dispatchEvent(new Event('focus'))`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false,'Window focus rechecks a cleared draft even when page visibility and route did not change');
  await run(`sessionStorage.setItem('dbc_checkout_draft_v1:guest',window.savedGuestDraft);window.dispatchEvent(new Event('focus'))`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),true,'Window focus can also show the exact restored draft');
  await run(`fixture.items=[{listingId:'different',start:'2026-12-01',end:'2026-12-02'}];renderFixture()`);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false);
  await run(`fixture.items=[];renderFixture()`);await run(`fixture.items=[{listingId:'camera',start:'2026-12-01',end:'2026-12-02'}];renderFixture()`);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false);
  await run(`fixture.path='/checkout';renderFixture()`);await run(`fixture.path='/checkout/success';sessionStorage.removeItem('dbc_checkout_resume_v1');fixture.items=[];renderFixture()`);await run(`fixture.path='/gear';fixture.items=[{listingId:'camera',start:'2026-12-01',end:'2026-12-02'}];renderFixture()`);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false,'successful cleanup does not revive an old checkout for the next basket');
  await run(`fixture.account={_id:'renter-one',name:'Fixture Renter'};fixture.path='/checkout';renderFixture()`);
  await run(`sessionStorage.setItem('dbc_checkout_draft_v1:account:renter-one',JSON.stringify({version:1,savedAt:Date.now(),fields:{email:'test@example.invalid'}}));fixture.path='/account';fixture.role='renter';renderFixture()`);
  for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`);attempt++)await wait(50);
  const renterResumeState = await browser.evaluate(`({path:window.fixture.path,role:window.fixture.role,items:window.fixture.items,marker:sessionStorage.getItem('dbc_checkout_resume_v1'),draft:sessionStorage.getItem('dbc_checkout_draft_v1:account:renter-one'),link:document.querySelector('[data-testid="continue-checkout"]')?.getAttribute('href')})`);
  assert.equal(renterResumeState.link,'/checkout',`the authenticated renter shell offers resume: ${JSON.stringify(renterResumeState)}`);
  await run(`fixture.avatar='/avatar-retry.png';renderFixture()`);await wait(1900);
  assert(await browser.evaluate(`document.querySelector('[data-testid="account-header-avatar"]')?.naturalWidth>0`),'The renter header retries a temporary photo failure');
  assert.equal(photoRequests['/avatar-retry.png'],2);
  await run(`fixture.avatar='/avatar-fail.png';renderFixture()`);await wait(1800);
  assert.equal(photoRequests['/avatar-fail.png'],2,'A broken photo receives one automatic retry');
  await run(`fixture.avatar='/avatar-other.png';renderFixture()`);assert(await browser.evaluate(`document.querySelector('[data-testid="account-header-avatar"]')?.naturalWidth>0`));
  await run(`fixture.avatar='/avatar-fail.png';renderFixture()`);await wait(1800);
  assert.equal(photoRequests['/avatar-fail.png'],4,'A→B→A starts a fresh retry lifecycle');
  for (const showActions of [false, true]) {
    for (const credit of ['£12.00', '£12,345.67']) {
      await run(`fixture.showActions=${showActions};fixture.credit=${JSON.stringify(credit)};renderFixture()`);
      for (const width of [320, 390, 640, 641, 768, 1440]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<641}); await wait(100);
        const geometry=await browser.evaluate(`(()=>{
          const selectors=['[data-testid="continue-checkout"]','[data-testid="account-profile-menu-trigger"]','[data-testid="account-top-actions"] > a','[data-testid="account-top-actions"] > button'];
          const controls=selectors.flatMap(s=>Array.from(document.querySelectorAll(s))).map(el=>{const r=el.getBoundingClientRect();return {label:el.textContent,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}});
          const overlap=controls.some((a,i)=>controls.slice(i+1).some(b=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top));
          return {controls,overlap,pageWidth:document.documentElement.scrollWidth};
        })()`);
        assert(!geometry.overlap && geometry.pageWidth<=width && geometry.controls.every(c=>c.left>=0 && c.right<=width),JSON.stringify({width,showActions,credit,geometry}));
        if(width<=640) assert(geometry.controls.every(c=>c.width>=44&&c.height>=44),JSON.stringify({width,showActions,geometry}));
        { const image=await browser.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-resume-account-${width}-${showActions?'actions':'simple'}-${credit === '£12.00'?'normal':'long'}.png`,Buffer.from(image.data,'base64')); }
      }
    }
  }
  await run(`fixture.showActions=false;renderFixture()`);
  for (const width of [320, 640, 641, 1440]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:width<641});
    const result = await browser.evaluate(`new Promise(resolve => {
      const trigger=document.querySelector('[data-testid="account-profile-menu-trigger"]');
      trigger.focus();
      trigger.click();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const profile=document.querySelector('#renter-profile-menu');
        const action=profile?.querySelector('[data-testid="account-profile-menu"]');
        action?.focus();
        action?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true}));
        const stillOpen=trigger.getAttribute('aria-expanded')==='true';
        const bounds=profile?.getBoundingClientRect();
        const outside=document.querySelector('[aria-label="DB Cinema Rentals home"]');
        outside.focus();
        requestAnimationFrame(() => requestAnimationFrame(() => resolve({
          stillOpen, insideViewport:bounds?.left>=0&&bounds?.right<=innerWidth&&bounds?.bottom<=innerHeight,
          closed:trigger.getAttribute('aria-expanded')==='false', focusKept:document.activeElement===outside
        })));
      }));
    })`);
    assert.deepEqual(result,{stillOpen:true,insideViewport:true,closed:true,focusKept:true},`Account profile keyboard and layout at ${width}px`);
  }
  await run(`document.querySelector('[data-testid="management-navigation-toggle"]').click()`);
  const desktopExit = await browser.evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const menu=document.querySelector('#renter-site-links-menu');
    const link=menu?.querySelector('a');
    link?.focus();
    const outside=document.querySelector('[aria-label="DB Cinema Rentals home"]');
    outside.focus();
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(!!link&&!document.querySelector('#renter-site-links-menu')&&document.activeElement===outside)));
  })))`);
  assert.equal(desktopExit,true,'Desktop site navigation dismisses when focus leaves without stealing focus');
  await run(`fixture.path='/admin';fixture.role='admin';fixture.avatar='/avatar-private.png';renderFixture()`);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false,'admin management never exposes renter resume');assert.equal(photoRequests['/avatar-private.png'],undefined,'The admin shell never fetches the supplied renter image');
  await run(`fixture.role=null;renderFixture()`);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="continue-checkout"]')`),false,'admin login using the public header also hides renter resume');
  console.log('PASS real SiteHeader fixture: resume visibility, changed and empty cart, geometry, focus and reduced motion.');
 }finally{try{browser?.close()}catch{}if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill();await browserClosed;server.close();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:200})}
})().catch(error=>{console.error(error);process.exitCode=1});
