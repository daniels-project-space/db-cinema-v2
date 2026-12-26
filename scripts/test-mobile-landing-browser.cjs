const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), source = fs.readFileSync(root + '/scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const homePageSource = fs.readFileSync(root + '/src/app/page.tsx', 'utf8');
const fixtureSource = fs.readFileSync(root + '/scripts/fixtures/mobile-landing.tsx', 'utf8');
const homeHeroClasses = homePageSource.match(/data-testid="home-hero"\s+className="([^"]+)"/)?.[1];
const fixtureHeroClasses = fixtureSource.match(/data-testid="mobile-landing-hero"\s+className="([^"]+)"/)?.[1];
assert(homeHeroClasses && fixtureHeroClasses === homeHeroClasses, 'The mobile fixture must use the real homepage hero layout');
const homeHeroPosition = homePageSource.indexOf('data-testid="home-hero"');
const homeCategoriesPosition = homePageSource.indexOf('<HomeCategoryGrid categories={categories} />');
const homeReviewsPosition = homePageSource.indexOf('<section id="reviews"');
assert(homeHeroPosition >= 0 && homeCategoriesPosition > homeHeroPosition && homeReviewsPosition > homeCategoriesPosition,
  'The main review section remains after the catalogue categories');
assert(!homePageSource.includes('<HowItWorksSteps />'),
  'The homepage no longer renders the How it works band (the standalone /how-it-works route stays)');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-mobile-landing-'));
  const mockPlugin = {
    name: 'mobile-landing-fixture-mocks',
    setup(build) {
      build.onResolve({ filter: /^next\/(link|image)$/ }, args => ({ path: args.path.split('/')[1], namespace: 'mobile-fixture' }));
      build.onResolve({ filter: /@\/components\/GafferCall$/ }, () => ({ path: 'gaffer-call', namespace: 'mobile-fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'mobile-fixture' }, args => ({
        loader: 'jsx',
        resolveDir: root,
        contents: args.path === 'link'
          ? 'import React from "react"; export default function Link({ href, children, ...props }) { return React.createElement("a", { href, ...props }, children); }'
          : args.path === 'image'
            ? 'import React from "react"; export default function Image(props) { return React.createElement("img", props); }'
            : 'import React from "react"; export function GafferCall({ label = "Call us", className = "" }) { return React.createElement("button", { type: "button", className }, label); }',
      }));
    },
  };
  await require('esbuild').build({
    entryPoints: [root + '/scripts/fixtures/mobile-landing.tsx'],
    outfile: dir + '/fixture.js',
    bundle: true,
    external: ['/images/*'],
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    tsconfig: root + '/tsconfig.json',
    plugins: [mockPlugin],
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  });
  const css = await require('postcss')([require('@tailwindcss/postcss')({ base: root })])
    .process(fs.readFileSync(root + '/src/app/globals.css', 'utf8'), { from: root + '/src/app/globals.css' });
  fs.appendFileSync(dir + '/fixture.css', css.css);

  const media = new Set([
    'intro.mp4', 'intro-mobile.mp4', 'intro2.mp4', 'intro2-mobile.mp4', 'loop.mp4', 'loop-mobile.mp4',
    'intro-mobile-portrait.mp4', 'intro2-mobile-portrait.mp4', 'loop-mobile-portrait.mp4',
    'intro-poster.jpg', 'intro-mobile-portrait-poster.webp', 'intro2-poster.jpg', 'loop-poster.jpg',
  ]);
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') { res.setHeader('Content-Type', 'application/javascript'); return res.end(fs.readFileSync(dir + '/fixture.js')); }
    if (req.url === '/fixture.css') { res.setHeader('Content-Type', 'text/css'); return res.end(fs.readFileSync(dir + '/fixture.css')); }
    const name = decodeURIComponent((req.url || '').slice(1));
    if (name === 'images/home/rental-flow-atlas-20261103-fixed.webp') {
      res.setHeader('Content-Type', 'image/webp');
      return fs.createReadStream(root + '/public/' + name).pipe(res);
    }
    if (media.has(name)) {
      const file = root + '/public/' + name, size = fs.statSync(file).size;
      res.setHeader('Content-Type', name.endsWith('.mp4') ? 'video/mp4' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
      if (name.endsWith('.mp4')) res.setHeader('Accept-Ranges', 'bytes');
      const match = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
      if (match && name.endsWith('.mp4')) {
        const start = Number(match[1]), end = Math.min(match[2] ? Number(match[2]) : size - 1, size - 1);
        res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.setHeader('Content-Length', size);
      return fs.createReadStream(file).pipe(res);
    }
    res.setHeader('Content-Type', 'text/html');
    const blockScript = new URL(req.url || '/', 'http://fixture.local').searchParams.has('block-video')
      ? `<script>window.__allowLandingVideo=false;window.__nativeLandingPlay=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){if(!window.__allowLandingVideo){const error=new Error('Autoplay blocked by test');error.name='NotAllowedError';return Promise.reject(error)}return window.__nativeLandingPlay.apply(this,arguments)};const auto=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'autoplay');Object.defineProperty(HTMLMediaElement.prototype,'autoplay',{configurable:true,get(){return false},set(value){if(!value&&auto?.set)auto.set.call(this,false)}});const set=Element.prototype.setAttribute;Element.prototype.setAttribute=function(name,value){if(name.toLowerCase()==='autoplay'&&this instanceof HTMLMediaElement)return;return set.call(this,name,value)}</script>`
      : '';
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#08080a}</style></head><body><div id="root"></div>${blockScript}<script src="/fixture.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser, chrome;
  try {
    if (!process.env.DBC_CDP_URL) {
      chrome = await require('./lib/headlessChrome.cjs').launchHeadlessChrome();
      process.env.DBC_CDP_URL = `http://localhost:${chrome.port}`;
    }
    browser = await connect('about:blank');
    await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable'); await browser.cmd('Page.bringToFront');
    const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    const navigateToFreshDocument = async url => {
      const previousTimeOrigin = await browser.evaluate('performance.timeOrigin');
      await browser.cmd('Page.navigate', { url });
      for (let attempt = 0; attempt < 100; attempt++) {
        const documentState = await browser.evaluate('({timeOrigin:performance.timeOrigin,readyState:document.readyState})');
        if (documentState.timeOrigin !== previousTimeOrigin && documentState.readyState === 'complete') return;
        await wait(25);
      }
      throw new Error(`Navigation did not commit a fresh document: ${url}`);
    };
    await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await browser.cmd('Emulation.setTouchEmulationEnabled', { enabled: true });
    await browser.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await navigateToFreshDocument('http://127.0.0.1:' + server.address().port);
    if (process.env.DBC_HOME_STEPS_LAYOUT_ONLY === '1') {
      await browser.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      for (const [width, height] of [[320, 568], [390, 740], [768, 900], [1440, 900]]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await navigateToFreshDocument('http://127.0.0.1:' + server.address().port + '/?rental-steps');
        const details = await browser.evaluate(`(async()=>{
          const section=document.querySelector('[aria-labelledby="how-it-works-heading"]');
          section.scrollIntoView({block:'start',behavior:'instant'});
          const cards=[...section.querySelectorAll('article')];
          const grid=section.querySelector('[aria-label="Four steps to rent cinema gear"]');
          const atlas=new Image();
          atlas.src='/images/home/rental-flow-atlas-20261103-fixed.webp';
          await atlas.decode();
          return {height:section.getBoundingClientRect().height,
            columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,atlasWidth:atlas.naturalWidth,
            scores:cards.map(card=>({text:card.querySelector('h3').textContent,height:card.getBoundingClientRect().height,
              art:getComputedStyle(card.querySelector('[style*="--step-image-position"]')).backgroundImage,
              overflow:card.scrollWidth>card.clientWidth+1,
              copyRight:Math.max(...[...card.querySelectorAll('h3,p')].map(element=>{
                const text=document.createRange();
                text.selectNodeContents(element);
                return text.getBoundingClientRect().right;
              }))})),
            cta:section.querySelector('a').getBoundingClientRect().height};
        })()`);
        const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-landing-steps-${process.env.DBC_STEPS_CAPTURE || 'after'}-${width}.png`,Buffer.from(screenshot.data,'base64'));
        assert(details.scores.length===4&&details.atlasWidth>0&&details.scores.every(card=>card.art.includes('rental-flow-atlas')&&!card.overflow)&&details.cta>=44,JSON.stringify(details));
        if(width<600) {
          assert(details.height<1000&&details.scores.every(card=>card.height<200),JSON.stringify(details));
          // The mobile contact launcher is 48px wide and sits 12px from the right.
          assert(details.scores.every(card=>card.copyRight<=width-60),JSON.stringify(details));
        }
        else assert(details.columns===(width>=1024?4:2)&&details.scores.every(card=>card.height>=320),JSON.stringify(details));
      }
      console.log('PASS home rental steps fit at 320, 390, 768 and 1440 px with atlas art and all four steps.');
      return;
    }
    if (process.env.DBC_HERO_BUFFER_RECOVERY_ONLY === '1') {
      for (const width of [390, 1440]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 });
        await navigateToFreshDocument('http://127.0.0.1:' + server.address().port);
        const playbackState = `(() => {
          const video = document.querySelector('[data-testid="hero-video-intro"]');
          const poster = document.querySelector('[data-testid="hero-static-poster"]');
          return {paused: video?.paused, time: video?.currentTime, posterOnTop: poster?.style.zIndex === '2', posterLoaded: poster?.naturalWidth > 0};
        })()`;
        for (let count = 0; count < 100; count++) {
          const current = await browser.evaluate(playbackState);
          if (current.time >= .35 && current.paused === false && !current.posterOnTop) break;
          await wait(50);
        }
        const started = await browser.evaluate(playbackState);
        assert(started.time >= .35 && started.paused === false && !started.posterOnTop, `Intro starts at ${width}px: ${JSON.stringify(started)}`);
        await browser.evaluate(`(() => {
          const video = document.querySelector('[data-testid="hero-video-intro"]');
          Object.defineProperty(video, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_CURRENT_DATA });
          const suppressNativeResume = event => {
            if (event.isTrusted) event.stopImmediatePropagation();
          };
          video.addEventListener('playing', suppressNativeResume, true);
          window.restoreHeroPlayback = () => {
            delete video.readyState;
            video.removeEventListener('playing', suppressNativeResume, true);
          };
          video.dispatchEvent(new Event('waiting'));
        })()`);
        for (let count = 0; count < 110 && !(await browser.evaluate(playbackState)).posterOnTop; count++) await wait(50);
        const stalled = await browser.evaluate(playbackState);
        assert(stalled.posterOnTop && stalled.posterLoaded, `A prolonged stall shows the loaded poster at ${width}px: ${JSON.stringify(stalled)}`);
        assert.equal(stalled.paused, false, `Showing the poster must leave native buffering and autoplay active at ${width}px`);
        await browser.evaluate(`(() => {
          const video = document.querySelector('[data-testid="hero-video-intro"]');
          window.restoreHeroPlayback();
          video.dispatchEvent(new Event('playing'));
        })()`);
        for (let count = 0; count < 40 && (await browser.evaluate(playbackState)).posterOnTop; count++) await wait(50);
        assert.equal((await browser.evaluate(playbackState)).posterOnTop, false, `Playback returns automatically at ${width}px`);
      }
      console.log('PASS landing video keeps buffering behind the poster and resumes at 390px and 1440px.');
      return;
    }
    const layouts=[];
    const compactLandscape = [[640,300],[667,375],[844,390],[932,430]];
    const dimensions = process.env.DBC_HERO_LANDSCAPE_ONLY === '1' ? compactLandscape
      : [[320,640],[320,560],[390,844],[390,640],[430,932],...compactLandscape,[639,800],[640,800],[768,900],[1024,600],[1024,844],[1280,600],[1280,844],[1440,600],[1440,844],[2560,1440]];
    for (const [width,height] of dimensions) {
      const mobileViewport = width <= 768 || compactLandscape.some(([w,h]) => w === width && h === height);
      const compactVideoSource = !(width >= 1024 && width > height);
      await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobileViewport ? 3 : 1, mobile: mobileViewport }); await wait(100);
      await browser.cmd('Emulation.setTouchEmulationEnabled', { enabled: mobileViewport });
      await navigateToFreshDocument('http://127.0.0.1:' + server.address().port);
      for (let count = 0; count < 90 && !(await browser.evaluate(`(() => {const v=document.querySelector('video');return v && v.currentTime > .35 && !v.paused})()`)); count++) await wait(100);
      for (let count = 0; count < 40 && !(await browser.evaluate(`(()=>{const e=[...document.querySelectorAll('a,button')].find(node=>node.textContent.includes('Book rental gear'));return e&&Number(getComputedStyle(e.parentElement).opacity)>=.98})()`)); count++) await wait(100);
      if(width>=1024) for(let count=0;count<35&&!(await browser.evaluate(`(()=>{const labels=[...document.querySelectorAll('[data-testid="hero-gear-callouts"] text')].filter(node=>['CAMERAS','LENSES','LIGHTING','AUDIO'].includes(node.textContent.trim().toUpperCase()));return labels.length===4&&labels.every(node=>Number(getComputedStyle(node.parentElement).opacity)>.95)})()`));count++) await wait(100);
      const layout = await browser.evaluate(`(() => {
      const box = selector => { const e=document.querySelector(selector); if(!e)return null; const r=e.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,height:r.height}; };
      const hero=document.querySelector('[data-testid="mobile-landing-hero"]')?.getBoundingClientRect();
      const videos=[...document.querySelectorAll('video')];
      const reviewTrack=document.querySelector('.hygglo-review-track');
      const reviewTrackX=reviewTrack?new DOMMatrix(getComputedStyle(reviewTrack).transform).m41:0;
      const reviewCard=reviewTrack?.querySelector('[data-testid="hygglo-review-card"]');
      const reviewCardRect=reviewCard?.getBoundingClientRect();
      const reviewTextRect=reviewCard?.querySelector('.hygglo-review-quote')?.getBoundingClientRect();
      const callouts=document.querySelector('[data-testid="hero-gear-callouts"]');
      const gearCalloutsVisible=!!callouts&&getComputedStyle(callouts).display!=='none'&&getComputedStyle(callouts).visibility!=='hidden';
      const calloutNodes=[...(callouts?.querySelectorAll('text')??[])].filter(node=>['CAMERAS','LENSES','LIGHTING','AUDIO'].includes(node.textContent.trim().toUpperCase()));
      const legacyNavProbe=document.createElement('nav');legacyNavProbe.className='hero-mobile-category-nav';document.body.appendChild(legacyNavProbe);const legacyNavDisplay=getComputedStyle(legacyNavProbe).display;legacyNavProbe.remove();
      const calloutText=callouts?.textContent?.toUpperCase()??'';
      const extraCategories=!!document.querySelector('[data-testid="hero-mobile-callouts"], [data-testid="hero-mobile-category-nav"]');
      const heroReviewLink=box('[data-testid="hero-review-link"]');
      const heroReviewSummary=document.querySelector('[data-testid="hero-review-summary"]')?.textContent.trim()??'';
      const heroActions=['Book rental gear','How it works','Call us'].map(label=>{const e=[...document.querySelectorAll('a,button')].find(node=>node.textContent.includes(label));if(!e)return{label,found:false};const r=e.getBoundingClientRect();return{label,found:true,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,groupOpacity:Number(getComputedStyle(e.parentElement).opacity),insideHero:!!hero&&r.left>=hero.left&&r.right<=hero.right&&r.top>=hero.top&&r.bottom<=hero.bottom}});
      const hud=document.querySelector('[data-testid="viewfinder-location-label"]')?.parentElement;
      const location=document.querySelector('[data-testid="viewfinder-location-label"]');
      const iso=document.querySelector('[data-testid="viewfinder-iso-label"]');
      const playPrompt=[...document.querySelectorAll('button,a,[role="button"]')].some(node=>/play\s+(?:the\s+)?film/i.test(node.textContent||''));
      const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom}};
      const overlaps=(a,b)=>!!a&&!!b&&a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
      const categoryRects=calloutNodes.map(rect);
      const categoryLabelsVisible=calloutNodes.filter(node=>Number(getComputedStyle(node.parentElement).opacity)>.95).length;
      const categoryOutsideHero=categoryRects.some(category=>!hero||category.left<hero.left||category.right>hero.right||category.top<hero.top||category.bottom>hero.bottom);
      const locationRect=rect(location),isoRect=rect(iso);
      const tagline=rect(document.querySelector('.hero-tagline'));
      const visibleTopReadouts=[...hud.querySelectorAll('.vf-upper-readout')].filter(node=>node.getClientRects().length).map(rect);
      const taglineOverlapsHud=visibleTopReadouts.some(readout=>overlaps(tagline,readout));
      const activeVideo=videos.find(video=>Number(getComputedStyle(video).opacity)>=.98)??videos[0];
      const reviewSectionOrder = [...document.querySelectorAll('[data-testid="mobile-landing-hero"], [data-testid="mobile-next-section"]')].map(node=>node.getAttribute('data-testid'));
      return { width:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,hero:box('[data-testid="mobile-landing-hero"]'), next:box('[data-testid="mobile-next-section"]'), gearCalloutsVisible,legacyNavDisplay,calloutText,categoryLabelsVisible,categoryOutsideHero,categoryOverlapsActions:categoryRects.some(category=>heroActions.some(action=>overlaps(category,action))),categoryOverlapsReadouts:categoryRects.some(category=>overlaps(category,rect(location))||overlaps(category,rect(iso))),extraCategories,playPrompt,nativeControls:videos.some(video=>video.controls),heroReviewSummary,heroReviewHref:document.querySelector('[data-testid="hero-review-link"]')?.getAttribute('href'),heroReviewLink,reviewSectionOrder,heroActions,hudVisible:!!hud&&getComputedStyle(hud).display!=='none',locationVisible:!!location&&getComputedStyle(location).display!=='none',isoVisible:!!iso&&getComputedStyle(iso).display!=='none',locationOverlaps:heroActions.some(action=>overlaps(locationRect,action)),isoOverlaps:heroActions.some(action=>overlaps(isoRect)), rows:document.querySelectorAll('[data-testid="hygglo-review-row"]').length,
        reviewCard:reviewCardRect&&{left:reviewCardRect.left,right:reviewCardRect.right,width:reviewCardRect.width,center:(reviewCardRect.left+reviewCardRect.right)/2,textLeft:reviewTextRect?.left,textRight:reviewTextRect?.right},
        reviewTrackX,taglineOverlapsHud,topReadoutCount:visibleTopReadouts.length,
        video:activeVideo&&{src:activeVideo.currentSrc,paused:activeVideo.paused,time:activeVideo.currentTime,readyState:activeVideo.readyState,muted:activeVideo.muted,inline:activeVideo.playsInline,autoplay:activeVideo.autoplay,width:activeVideo.videoWidth,height:activeVideo.videoHeight} };
      })()`);
      const maxReviewBottomGap = layout.hero?.height * (width >= 1024 && height <= 800 ? 0.14 : 0.12);
      assert.equal(layout.overflow,false,`The mobile landing fits ${width}px without page overflow: ${JSON.stringify(layout)}`);
      assert(layout.hero && layout.next && layout.hero.bottom <= layout.next.top + 1, `The next section starts after the clipped hero video at ${width}px`);
      assert.equal(layout.extraCategories, false, `No extra category labels or bubble row is added at ${width}px`);
      assert.equal(layout.playPrompt, false, `The hero never gates its film behind a manual play control at ${width}px`);
      assert.equal(layout.nativeControls, false, `The hero video has no native player controls or manual playback gate at ${width}px`);
      if (width < 768) assert.equal(layout.legacyNavDisplay, 'none', `The previous mobile category overlay stays hidden at ${width}px`);
      assert.equal(layout.heroReviewSummary, '4.73 · 1,300+ renter reviews', `The hero restores the current compact renter-review line at ${width}px`);
      assert(layout.heroReviewLink && layout.heroReviewLink.height <= 24 && layout.heroReviewLink.top >= Math.max(...layout.heroActions.map(action => action.bottom)) && layout.heroReviewLink.bottom <= layout.hero.bottom && layout.hero.bottom - layout.heroReviewLink.bottom <= maxReviewBottomGap, `A compact review line stays under the booking controls in the lower hero area at ${width}px: ${JSON.stringify({ link: layout.heroReviewLink, hero: layout.hero, maxReviewBottomGap })}`);
      assert.equal(layout.gearCalloutsVisible, width >= 1280 && height > 700, `The gear callouts stay hidden where the viewBox crop clips them, then return on a wide, tall desktop (${width}x${height}px)`);
      assert.equal(layout.hudVisible, width >= 640, `The viewfinder HUD stays hidden on narrow phones and appears from the small-tablet breakpoint (${width}px)`);
      assert.equal(layout.locationVisible, width >= 1024 && height > 700, `The location overlay is shown only on desktop-width, tall-enough viewports (${width}x${height}px)`);
      assert.equal(layout.isoVisible, width >= 1024 && height > 700, `The ISO/exposure overlay is shown only on desktop-width, tall-enough viewports (${width}x${height}px)`);
      assert.equal(layout.locationOverlaps, false, `The location overlay stays clear of hero actions at ${width}px`);
      assert.equal(layout.isoOverlaps, false, `The ISO overlay stays clear of hero actions at ${width}px`);
      assert.equal(layout.taglineOverlapsHud, false, `Camera readouts stay clear of the tagline at ${width}x${height}px`);
      assert.equal(layout.topReadoutCount, width >= 640 && !(mobileViewport && height <= 440 && height <= width) ? 2 : 0,
        `Short landscape touch layouts leave room for the tagline and actions at ${width}x${height}px`);
      if(width<1280||height<=700) assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="hero-gear-callouts"]')).display`),"none",`The Cameras/Lenses/Lighting/Audio SVG overlay stays hidden where the viewBox crop would clip it (${width}x${height}px)`);
      if(width>=1280) assert(["CAMERAS","LENSES","LIGHTING","AUDIO"].every(label=>layout.calloutText.includes(label)),`Wide desktop preserves all four gear callout labels at ${width}px: ${layout.calloutText}`);
      if(width>=1280&&height>700) { assert.equal(layout.categoryLabelsVisible,4,`All four desktop category callouts fully fade in at ${width}px`); assert.equal(layout.categoryOutsideHero,false,`Desktop category callouts remain inside the hero at ${width}x${height}px`); assert.equal(layout.categoryOverlapsActions,false,`Desktop category callouts stay clear of hero actions at ${width}px`); assert.equal(layout.categoryOverlapsReadouts,false,`Desktop category callouts stay clear of the location and ISO readouts at ${width}px`); }
      assert(layout.heroActions.every(action=>action.found), `The same three hero actions remain available at ${width}px`);
      assert.equal(layout.heroReviewHref, '/#reviews', `The hero rating still links to the existing review section at ${width}px`);
      assert.deepEqual(layout.reviewSectionOrder, ['mobile-landing-hero', 'mobile-next-section'], `The review section remains after the hero at ${width}px`);
      assert(layout.heroActions.every(action=>action.width>0&&action.height>0&&action.insideHero&&action.groupOpacity>=0.98), `All hero actions finish fading in with visible boxes inside the hero at ${width}px: ${JSON.stringify(layout.heroActions)}`);
      if (width < 1024) assert(layout.heroActions.every(action=>Math.round(action.height)>=44), `Touch targets are at least 44px tall without leaving the hero at ${width}px: ${JSON.stringify(layout.heroActions)}`);
      assert.equal(layout.rows, 1, `A one-review feed still renders a moving review rail at ${width}px`);
      // Check the card's layout independently of its position in the moving rail.
      assert(layout.reviewCard && layout.reviewCard.left-layout.reviewTrackX >= -1 && layout.reviewCard.right-layout.reviewTrackX <= width+1, `The first review card fits the ${width}px rail before marquee translation: ${JSON.stringify(layout.reviewCard)}`);
      assert(layout.reviewCard.textLeft >= layout.reviewCard.left && layout.reviewCard.textRight <= layout.reviewCard.right, `Review text remains inside its full card at ${width}px: ${JSON.stringify(layout.reviewCard)}`);
      if (width <= 430) assert(Math.abs(layout.reviewCard.center - layout.reviewTrackX - width / 2) <= 2, `The first mobile card starts centered before its continuous marquee motion at ${width}px: ${JSON.stringify({ card: layout.reviewCard, trackX: layout.reviewTrackX })}`);
      assert(layout.video && !layout.video.paused && layout.video.time > 0.35 && layout.video.muted && layout.video.inline && layout.video.autoplay, `The landing film autoplays muted and inline at ${width}px`);
      assert(/\/(?:intro|intro2|loop)(?:-mobile(?:-portrait)?|)\.mp4$/.test(layout.video.src), `An expected cinematic clip is active at ${width}px: ${layout.video.src}`);
      if (compactVideoSource) {
        assert(layout.video.src.endsWith('-mobile.mp4'), `A compact viewport selects the landscape encode at ${width}x${height}: ${layout.video.src}`);
        assert(layout.video.width >= 1260 && layout.video.height >= 700 && layout.video.height <= 740, `Compact playback uses the sharper 1280x720 landscape encode at ${width}x${height}: ${JSON.stringify(layout.video)}`);
      } else {
        assert(!layout.video.src.includes('-mobile'), `A desktop viewport selects the full-resolution master at ${width}px: ${layout.video.src}`);
        assert(layout.video.width >= 1920 && layout.video.height >= 1080, `Desktop playback retains the full-resolution master at ${width}px: ${JSON.stringify(layout.video)}`);
      }
      layouts.push(layout);
      const responsiveScreenshot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbcinema-mobile-landing-${width}x${height}.png`, Buffer.from(responsiveScreenshot.data, 'base64'));

      if ([320, 390, 430, 768].includes(width)) {
        // Repeated mobile scrolling can expose a blank tail if video, review
        // motion, or reveal transitions change the page's height late.
        await wait(900);
        const scrollCycle = async cycle => {
          await browser.evaluate(`window.scrollTo({top:0,left:0,behavior:'instant'})`);
          await wait(90);
          const top = await browser.evaluate(`(()=>({scrollY,documentHeight:document.documentElement.scrollHeight,bodyHeight:document.body.scrollHeight,rootBottom:document.querySelector('#root').getBoundingClientRect().bottom+scrollY,reviewState:getComputedStyle(document.querySelector('.hygglo-review-track')).animationPlayState,videoTime:document.querySelector('video')?.currentTime}))()`);
          await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,left:0,behavior:'instant'})`);
          await wait(90);
          const bottom = await browser.evaluate(`(()=>{const rootBottom=document.querySelector('#root').getBoundingClientRect().bottom+scrollY,height=document.documentElement.scrollHeight;return{scrollY,documentHeight:height,bodyHeight:document.body.scrollHeight,rootBottom,contentTailGap:height-Math.max(innerHeight,rootBottom),maxScroll:height-innerHeight}})()`);
          assert(bottom.contentTailGap <= 2, `Landing has no scrollable blank tail after cycle ${cycle} at ${width}px: ${JSON.stringify(bottom)}`);
          const collapsedHeight = Math.max(480, height - 180);
          await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: collapsedHeight, deviceScaleFactor: mobileViewport ? 3 : 1, mobile: mobileViewport });
          await wait(100);
          await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,left:0,behavior:'instant'})`);
          await wait(90);
          const collapsed = await browser.evaluate(`(()=>{const rootBottom=document.querySelector('#root').getBoundingClientRect().bottom+scrollY,height=document.documentElement.scrollHeight;return{scrollY,innerHeight,visualHeight:visualViewport?.height,documentHeight:height,rootBottom,contentTailGap:height-Math.max(innerHeight,rootBottom)}})()`);
          assert(collapsed.contentTailGap <= 2, `Landing has no blank tail while the mobile browser toolbar reduces the viewport at ${width}px: ${JSON.stringify(collapsed)}`);
          if (cycle === 2) {
            const shot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            fs.writeFileSync(`/tmp/dbcinema-mobile-landing-scroll-collapsed-${width}.png`, Buffer.from(shot.data, 'base64'));
          }
          await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobileViewport ? 3 : 1, mobile: mobileViewport });
          await wait(100);
          await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,left:0,behavior:'instant'})`);
          await wait(90);
          const expanded = await browser.evaluate(`(()=>{const rootBottom=document.querySelector('#root').getBoundingClientRect().bottom+scrollY,height=document.documentElement.scrollHeight;return{scrollY,innerHeight,visualHeight:visualViewport?.height,documentHeight:height,rootBottom,contentTailGap:height-Math.max(innerHeight,rootBottom)}})()`);
          assert(expanded.contentTailGap <= 2, `Landing has no blank tail after the mobile browser toolbar expands the viewport at ${width}px: ${JSON.stringify(expanded)}`);
          console.log(`LANDING_DYNAMIC_VIEWPORT ${JSON.stringify({ width, collapsed, expanded })}`);
          if (cycle === 2) {
            const shot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
            fs.writeFileSync(`/tmp/dbcinema-mobile-landing-scroll-bottom-${width}.png`, Buffer.from(shot.data, 'base64'));
          }
          await browser.evaluate(`window.scrollTo({top:0,left:0,behavior:'instant'})`);
          await wait(90);
          const returnedTop = await browser.evaluate(`(()=>({scrollY,documentHeight:document.documentElement.scrollHeight,rootBottom:document.querySelector('#root').getBoundingClientRect().bottom+scrollY}))()`);
          assert(returnedTop.scrollY <= 1, `Landing returns to the real page top after scroll cycle ${cycle} at ${width}px: ${JSON.stringify(returnedTop)}`);
          assert(Math.abs(returnedTop.documentHeight-bottom.documentHeight) <= 2, `Landing page height stays stable across scroll cycle ${cycle} at ${width}px: ${JSON.stringify({top, bottom, returnedTop})}`);
          return { cycle, width, top, bottom, returnedTop };
        };
        for (let cycle = 1; cycle <= 3; cycle++) await scrollCycle(cycle);
      }

      if (width <= 430) {
        await browser.evaluate(`document.querySelector('[data-testid="hygglo-review-row"]').scrollIntoView({block:'center'})`);
        const marqueePaused = await browser.evaluate(`(() => {const animation=document.querySelector('.hygglo-review-track').getAnimations()[0];if(!animation)return false;animation.pause();animation.currentTime=0;return true})()`);
        assert.equal(marqueePaused, true, `The review marquee animation can be sampled at its initial frame at ${width}px`);
        const centeredReview = await browser.evaluate(`(() => {const r=document.querySelector('[data-testid="hygglo-review-card"]').getBoundingClientRect();return{left:r.left,right:r.right,center:(r.left+r.right)/2}})()`);
        assert(centeredReview.left >= 0 && centeredReview.right <= width && Math.abs(centeredReview.center-width/2) <= 2, `The scrolled-to review screenshot shows an actually centered, complete card at ${width}px: ${JSON.stringify(centeredReview)}`);
        const reviewScreenshot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        fs.writeFileSync(`/tmp/dbcinema-mobile-reviews-${width}x${height}.png`, Buffer.from(reviewScreenshot.data, 'base64'));
        await browser.evaluate(`document.querySelector('.hygglo-review-track').getAnimations()[0].play()`);
        await browser.evaluate('scrollTo(0,0)');
      }
    }
    const layout=layouts.find(item=>item.width===390);
    await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }); await wait(100);
    await navigateToFreshDocument('http://127.0.0.1:' + server.address().port);
    for (let count = 0; count < 90 && !(await browser.evaluate(`(() => {const v=document.querySelector('video');return v && v.currentTime > .35 && !v.paused})()`)); count++) await wait(100);

    const trackBefore = await browser.evaluate(`(() => {const e=document.querySelector('.hygglo-review-track');return {name:getComputedStyle(e).animationName,state:getComputedStyle(e).animationPlayState,duration:getComputedStyle(e).animationDuration,x:new DOMMatrix(getComputedStyle(e).transform).m41}})()`);
    await wait(1000);
    const trackAfter = await browser.evaluate(`new DOMMatrix(getComputedStyle(document.querySelector('.hygglo-review-track')).transform).m41`);
    assert.equal(trackBefore.name, 'hygglo-marquee-x');
    assert.equal(trackBefore.state, 'running');
    assert.equal(trackBefore.duration, '64s');
    assert(trackAfter < trackBefore.x - 3, 'The actual single-review row visibly moves on mobile');

    const handoffWaiting = await browser.evaluate(`(() => {const [first,second]=document.querySelectorAll('video');window.__resolveSecondClip=null;second.play=()=>new Promise(resolve=>window.__resolveSecondClip=resolve);first.dispatchEvent(new Event('ended'));return{first:first.style.opacity,second:second.style.opacity,transition:second.style.transition,waiting:typeof window.__resolveSecondClip==='function'}})()`);
    assert(handoffWaiting.waiting && handoffWaiting.first === '1' && handoffWaiting.second === '0', `A buffered-out next shot must not hide the current one before it starts: ${JSON.stringify(handoffWaiting)}`);
    assert(handoffWaiting.transition.startsWith('opacity 360ms'), `Ready clips crossfade instead of hard-cutting: ${handoffWaiting.transition}`);
    await browser.evaluate(`window.__resolveSecondClip()`);
    for (let count = 0; count < 20 && !(await browser.evaluate(`document.querySelectorAll('video')[1].style.opacity==='1'`)); count++) await wait(25);
    assert.equal(await browser.evaluate(`document.querySelectorAll('video')[1].style.opacity`), '1', 'The next clip is revealed after its play request succeeds');
    await navigateToFreshDocument('http://127.0.0.1:' + server.address().port);

    await browser.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const reducedBefore = await browser.evaluate(`(() => {const e=document.querySelector('.hygglo-review-track');return {animation:getComputedStyle(e).animationName,transform:getComputedStyle(e).transform}})()`);
    await wait(1000);
    const reducedAfter = await browser.evaluate(`getComputedStyle(document.querySelector('.hygglo-review-track')).transform`);
    assert.deepEqual(reducedBefore, {animation:'none', transform:'none'});
    assert.equal(reducedAfter, 'none', 'Reduced motion leaves the reviews static');
    for (let count = 0; count < 40 && !(await browser.evaluate(`document.querySelector('video')?.paused`)); count++) await wait(25);
    const reducedVideo = await browser.evaluate(`(() => {const video=document.querySelector('video'),button=document.querySelector('[data-testid="hero-video-play"]'),poster=document.querySelector('[data-testid="hero-static-poster"]');return{paused:video?.paused,button:!!button&&getComputedStyle(button).display!=='none',time:video?.currentTime,autoplay:video?.autoplay,posterLoaded:!!poster&&poster.complete&&poster.naturalWidth>0,posterVisible:!!poster&&getComputedStyle(poster).display!=='none'&&poster.getBoundingClientRect().width>0}})()`);
    assert(reducedVideo.paused && !reducedVideo.button && !reducedVideo.autoplay && reducedVideo.posterLoaded && reducedVideo.posterVisible, `Reduced motion keeps a clear static poster and never shows a play prompt: ${JSON.stringify(reducedVideo)}`);

    const screenshot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync('/tmp/dbcinema-mobile-landing-reduced-motion-poster.png', Buffer.from(screenshot.data, 'base64'));
    const manyReviewsUrl = 'http://127.0.0.1:' + server.address().port + '/?many';
    const reviewRail = 'document.querySelector(\'.hygglo-review-marquee\')';
    const reviewScroll = `(${reviewRail}).scrollLeft`;
    await navigateToFreshDocument(manyReviewsUrl);
    await browser.evaluate(`(${reviewRail}).focus()`);
    await browser.cmd('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowRight', code:'ArrowRight', windowsVirtualKeyCode:39});
    assert(await browser.evaluate(reviewScroll) > 250, 'Arrow keys move through the reviews with reduced motion');
    await browser.cmd('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowLeft', code:'ArrowLeft', windowsVirtualKeyCode:37});
    assert.equal(await browser.evaluate(reviewScroll), 0);
    await browser.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await navigateToFreshDocument('http://127.0.0.1:' + server.address().port + '/?many');
    for (let count = 0; count < 80 && !(await browser.evaluate(`document.querySelectorAll('[data-testid="hygglo-review-row"]').length===3`)); count++) await wait(50);
    await browser.evaluate(`document.querySelectorAll('[data-testid="hygglo-review-row"] .hygglo-review-track').forEach(track=>{const animation=track.getAnimations()[0];if(animation){animation.pause();animation.currentTime=0}})`);
    const fullFeed = await browser.evaluate(`(() => [...document.querySelectorAll('[data-testid="hygglo-review-row"]')].map(row=>{
      const cards=row.querySelector('.hygglo-review-group:not([aria-hidden])')?.querySelectorAll('[data-testid="hygglo-review-card"]').length;
      const visibleCard=[...row.querySelectorAll('[data-testid="hygglo-review-card"]')].map(card=>card.getBoundingClientRect()).find(rect=>rect.left>=0&&rect.right<=innerWidth);
      return{cards,duration:getComputedStyle(row.querySelector('.hygglo-review-track')).animationDuration,card:visibleCard&&{left:visibleCard.left,right:visibleCard.right,center:(visibleCard.left+visibleCard.right)/2}};
    }))()`);
    assert.equal(fullFeed.length, 3, 'The full 100-review synthetic feed renders three populated rails');
    assert.deepEqual(fullFeed.map(row => row.cards), [34, 33, 33], 'All 100 entries are distributed across the review rows');
    assert.deepEqual(fullFeed.map(row => row.duration), ['116s', '112s', '112s'], 'Long review rails slow proportionally so cards remain readable');
    assert(fullFeed.every(row => row.card && row.card.left >= 0 && row.card.right <= 390), `Each row has a complete visible phone card, including the reverse-moving middle row: ${JSON.stringify(fullFeed)}`);
    assert(fullFeed.every(row => Math.abs(row.card.center - 195) <= 5), `A complete review card stays centered in every mobile rail: ${JSON.stringify(fullFeed)}`);
    const allReviews = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync('/tmp/dbcinema-mobile-landing-390-100reviews.png', Buffer.from(allReviews.data, 'base64'));
    const gesture = await browser.evaluate(`(() => {
      const rail = (${reviewRail});
      rail.scrollIntoView({block:'center',behavior:'instant'});
      const bounds = rail.getBoundingClientRect();
      return { x:Math.floor(bounds.right-36), y:Math.floor((bounds.top+bounds.bottom)/2) };
    })()`);
    await browser.cmd('Emulation.setTouchEmulationEnabled', {enabled:true, maxTouchPoints:1});
    await browser.cmd('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[gesture]});
    for (const distance of [25, 55, 90, 130, 180]) {
      await browser.cmd('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{x:gesture.x-distance,y:gesture.y}]});
      await wait(28);
    }
    await browser.cmd('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
    await wait(300);
    assert(await browser.evaluate(`(${reviewRail}).dataset.browsing==='true'&&${reviewScroll}>80`), 'A physical swipe enters manual browsing and moves to later reviews');
    const browseScreenshot = await browser.cmd('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync('/tmp/dbcinema-mobile-review-browsing.png', Buffer.from(browseScreenshot.data, 'base64'));
    const resumed = await browser.evaluate(`new Promise(resolve => {
      const rail = (${reviewRail});
      const track = rail.querySelector('.hygglo-review-track');
      let scrollPosition = rail.scrollLeft;
      const consumeScroll = () => { if (rail.dataset.browsing) scrollPosition = rail.scrollLeft; };
      rail.addEventListener('scroll', consumeScroll);
      const observer = new MutationObserver(() => {
        if (rail.dataset.browsing) return;
        const transform = new DOMMatrix(getComputedStyle(track).transform).m41;
        finish({difference:Math.abs(transform+scrollPosition),scrollLeft:rail.scrollLeft});
      });
      observer.observe(rail,{attributes:true,attributeFilter:['data-browsing']});
      const timer = setTimeout(() => finish(null), 12000);
      function finish(result) {
        observer.disconnect();
        clearTimeout(timer);
        rail.removeEventListener('scroll', consumeScroll);
        resolve(result);
      }
    })`);
    assert(resumed && resumed.scrollLeft === 0 && resumed.difference < 6, `After idle the ticker resumes from the visible cards: ${JSON.stringify(resumed)}`);
    await browser.cmd('Emulation.setTouchEmulationEnabled', {enabled:false});
    await browser.cmd('Emulation.setDeviceMetricsOverride', {width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await navigateToFreshDocument(manyReviewsUrl);
    const desktopWheel = await browser.evaluate(`(() => {
      const rail = document.querySelectorAll('.hygglo-review-marquee')[2];
      rail.scrollIntoView({block:'center',behavior:'instant'});
      const bounds = rail.getBoundingClientRect();
      return {x:Math.floor(bounds.left+40), y:Math.floor((bounds.top+bounds.bottom)/2)};
    })()`);
    await browser.cmd('Input.dispatchMouseEvent', {type:'mouseWheel',deltaX:236,deltaY:0,...desktopWheel});
    await wait(260);
    assert(await browser.evaluate(`[...document.querySelectorAll('.hygglo-review-marquee')][2].scrollLeft>100`), 'A horizontal pointer-wheel gesture browses reviews');
    await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await browser.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await navigateToFreshDocument('http://127.0.0.1:' + server.address().port + '/?block-video=1');
    for (let count = 0; count < 100 && !(await browser.evaluate(`(() => {const poster=document.querySelector('[data-testid="hero-static-poster"]');return poster?.complete&&poster.naturalWidth>0&&document.querySelector('video')?.paused})()`)); count++) await wait(50);
    const blockedFallback = await browser.evaluate(`(() => {const button=document.querySelector('[data-testid="hero-video-play"]'),video=document.querySelector('video'),poster=document.querySelector('[data-testid="hero-static-poster"]');return{hasManualPrompt:!!button,paused:video?.paused,autoplay:video?.autoplay,posterLoaded:!!poster&&poster.complete&&poster.naturalWidth>0,posterVisible:!!poster&&getComputedStyle(poster).display!=='none'&&poster.getBoundingClientRect().width>0,poster:video?.poster}})()`);
    assert(blockedFallback.paused && !blockedFallback.hasManualPrompt && !blockedFallback.autoplay && blockedFallback.posterLoaded && blockedFallback.posterVisible, `Blocked mobile autoplay retains the real poster without a manual playback prompt: ${JSON.stringify(blockedFallback)}`);
    await wait(850);
    const blockedActions = await browser.evaluate(`(() => {const hero=document.querySelector('[data-testid="mobile-landing-hero"]'),labels=['Book rental gear','How it works','Call us'];return labels.map(label=>{const node=[...hero.querySelectorAll('a,button')].find(item=>item.textContent.includes(label)),group=node?.parentElement,container=group?.parentElement;return{label,visible:!!node&&getComputedStyle(group).opacity>=.95&&getComputedStyle(node).pointerEvents!=='none',height:node?.getBoundingClientRect().height,groupOpacity:group&&getComputedStyle(group).opacity,groupPointerEvents:group&&getComputedStyle(group).pointerEvents,containerPointerEvents:container&&getComputedStyle(container).pointerEvents,mobileMatch:matchMedia('(max-width: 767px)').matches,reducedMotion:matchMedia('(prefers-reduced-motion: reduce)').matches,inline:group?.getAttribute('style')}})})()`);
    const blockedShot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync('/tmp/dbcinema-mobile-landing-390-static-poster.png', Buffer.from(blockedShot.data, 'base64'));
    assert(blockedActions.every(action=>action.visible&&action.height>=44), `The blocked-video fallback leaves the primary hero actions visible and usable: ${JSON.stringify(blockedActions)}`);
    await wait(850);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="hero-video-play"]')`), false, 'A blocked-autoplay page never adds a manual Play the film prompt');
    await browser.evaluate(`window.__allowLandingVideo=true;const video=document.querySelector('video');video.dispatchEvent(new Event('canplay'));document.dispatchEvent(new Event('visibilitychange'))`);
    for(let count=0;count<80&&!(await browser.evaluate(`(()=>{const video=document.querySelector('video');return video&&!video.paused&&video.currentTime>.35})()`));count++) await wait(50);
    const recoveredPlayback=await browser.evaluate(`(()=>{const video=document.querySelector('video');return{paused:video?.paused,time:video?.currentTime,manualPrompt:!!document.querySelector('[data-testid="hero-video-play"]'),poster:document.querySelector('[data-testid="hero-static-poster"]')?.complete}})()`);
    assert(!recoveredPlayback.paused&&recoveredPlayback.time>.35&&!recoveredPlayback.manualPrompt&&recoveredPlayback.poster,`The poster-only fallback automatically retries playback when the document becomes visible/source is ready: ${JSON.stringify(recoveredPlayback)}`);

    await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await navigateToFreshDocument('http://127.0.0.1:' + server.address().port + '/?block-video=1');
    for (let count = 0; count < 100 && !(await browser.evaluate(`(() => {const poster=document.querySelector('[data-testid="hero-static-poster"]');return poster?.complete&&poster.naturalWidth>0&&document.querySelector('video')?.paused})()`)); count++) await wait(50);
    const desktopBlocked = await browser.evaluate(`(() => {const button=document.querySelector('[data-testid="hero-video-play"]'),video=document.querySelector('video'),poster=document.querySelector('[data-testid="hero-static-poster"]');return{hasManualPrompt:!!button,paused:video?.paused,autoplay:video?.autoplay,posterLoaded:!!poster&&poster.complete&&poster.naturalWidth>0,posterVisible:!!poster&&getComputedStyle(poster).display!=='none'&&poster.getBoundingClientRect().width>0}})()`);
    assert(desktopBlocked.paused && !desktopBlocked.hasManualPrompt && !desktopBlocked.autoplay && desktopBlocked.posterLoaded && desktopBlocked.posterVisible, `Blocked desktop autoplay also retains a clear poster without a manual prompt: ${JSON.stringify(desktopBlocked)}`);
    const desktopBlockedShot = await browser.cmd('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync('/tmp/dbcinema-desktop-static-poster.png', Buffer.from(desktopBlockedShot.data, 'base64'));
    console.log('PASS landing callouts, muted inline autoplay, poster-only blocked/reduced-motion fallback on mobile and desktop, and mobile review-rail motion.');
    console.log('LAYOUTS', JSON.stringify(layouts));
  } finally {
    if (browser) { browser.close(); await fetch((process.env.DBC_CDP_URL || 'http://localhost:9224') + '/json/close/' + browser.tabId).catch(() => {}); }
    if (chrome) await chrome.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
