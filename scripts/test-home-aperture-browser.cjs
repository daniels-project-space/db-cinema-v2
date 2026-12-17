const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + '\nreturn connect;')(require);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const widths = (process.env.DBC_APERTURE_WIDTHS || '320,360,390,430,1280').split(',').map(Number);

(async () => {
  const client = await connect();
  try {
    await client.cmd('Page.enable');
    await client.cmd('Runtime.enable');
    client.on(message => {
      if (message.method === 'Runtime.exceptionThrown') console.error('PAGE_EXCEPTION', message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') console.error('PAGE_CONSOLE_ERROR', message.params.args?.map(argument => argument.value || argument.description).join(' '));
    });
    for (const width of widths) {
      await client.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await client.cmd('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await client.cmd('Page.navigate', { url: process.env.DBC_TEST_URL || 'http://127.0.0.1:41902/' });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="home-aperture-button"]')`); attempt++) await delay(100);
      const initial = await client.evaluate(`(() => {const button=document.querySelector('[data-testid="home-aperture-button"]'),gearFrames=[...document.querySelectorAll('iframe')].filter(frame=>frame.title==='Gear catalogue preview'||new URL(frame.src,location.href).pathname==='/gear');return {button:!!button,copy:document.querySelector('#home-closing-title')?.textContent,width:document.documentElement.scrollWidth,blades:button?.querySelectorAll('[data-aperture-blade]').length,gearFrames:gearFrames.length}})()`);
      assert(initial.button, `The aperture renders at ${width}px`);
      assert.equal(initial.copy, 'Your next shot starts here.', 'The accessible heading remains intact');
      assert(initial.width <= width, `The section does not overflow at ${width}px`);
      const wrappedCopy = await client.evaluate(`(() => {
        const copy = document.querySelector('[data-portal-copy]');
        const section = copy.closest('section').getBoundingClientRect();
        return [...copy.children].map(line => {
          const letters = [...line.querySelectorAll('[data-portal-letter]')];
          let offset = 0;
          return line.textContent.split(' ').map(word => {
            const rects = letters.slice(offset, offset + word.length).map(letter => letter.getBoundingClientRect());
            offset += word.length;
            return { word, rows: new Set(rects.map(rect => rect.top)).size,
              inside: rects.every(rect => rect.left >= section.left && rect.right <= section.right) };
          });
        }).flat();
      })()`);
      assert(wrappedCopy.length > 0 && wrappedCopy.every(word => word.rows === 1 && word.inside),
        `Animated copy wraps at word boundaries at ${width}px: ${JSON.stringify(wrappedCopy)}`);
      assert.equal(initial.blades, 8, 'The custom iris has eight aligned overlapping leaves');
      assert.equal(initial.gearFrames, 0, 'The home page does not embed a duplicate gear page');
      if (process.env.DBC_APERTURE_LAYOUT_ONLY === '1') continue;
      await client.evaluate(`document.querySelector('[data-testid="home-aperture-button"]').scrollIntoView({block:'end',behavior:'instant'})`);
      await delay(1200);
      let hydrated = false;
      for (let attempt = 0; attempt < 50 && !hydrated; attempt++) {
        hydrated = await client.evaluate(`(() => {const button=document.querySelector('[data-testid="home-aperture-button"]'),key=button&&Object.keys(button).find(key=>key.startsWith('__reactProps'));return Boolean(key&&button[key].onPointerEnter)})()`);
        if (!hydrated) await delay(100);
      }
      assert(hydrated, 'The aperture interaction hydrates before hover');
      const position = await client.evaluate(`(() => {
        const button=document.querySelector('[data-testid="home-aperture-button"]');
        button.scrollIntoView({block:'center',behavior:'instant'});
        const r=button.querySelector('[data-testid="home-aperture-iris"]').getBoundingClientRect();
        const x=r.left+r.width/2,y=r.top+r.height/2;
        const hit=document.elementFromPoint(x,y);
        return {x,y,hit:hit?.tagName,hitsIris:button.contains(hit)};
      })()`);
      assert(position.hitsIris, `The aperture can receive pointer input at ${width}px: ${JSON.stringify(position)}`);

      if (width === 320) {
        await client.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        await client.evaluate(`document.querySelector('[data-testid="home-aperture-button"]').focus()`);
        await delay(2600);
        assert.equal(await client.evaluate('location.pathname'), '/', 'Keyboard focus previews the button but does not auto-navigate');
        assert.equal(await client.evaluate(`!!document.querySelector('[role="progressbar"]')`), false, 'Only an actual hover or activation starts the timed hold');
        assert.equal(await client.evaluate('document.body.dataset.apertureTransition'), undefined, 'Focus alone never commits the iris transition');
        await client.evaluate(`document.activeElement?.blur()`);
      }

      await client.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await delay(100);
      await client.evaluate(`window.__apertureMotion=[]; (()=>{const sample=()=>{const letter=document.querySelector('[data-portal-letter]'),phase=document.body.dataset.apertureTransition;if(letter){const rect=letter.getBoundingClientRect();window.__apertureMotion.push({phase,x:rect.left,y:rect.top})}if(phase!=='committed'||!letter)requestAnimationFrame(sample)};requestAnimationFrame(sample)})()`);
      await client.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: position.x, y: position.y });
      await delay(1100);
      const charging = await client.evaluate(`(() => {const button=document.querySelector('[data-testid="home-aperture-button"]'),bar=document.querySelector('[role="progressbar"]'),blade=button?.querySelector('[data-aperture-blade]'),portal=document.querySelector('[data-testid="home-aperture-portal"]');return {progress:Number(bar?.getAttribute('aria-valuenow')||0),transform:blade&&getComputedStyle(blade).transform,route:location.pathname,bodyPhase:document.body.dataset.apertureTransition,wind:portal?.querySelectorAll('path').length,letters:[...document.querySelectorAll('[data-portal-letter]')].filter(letter=>getComputedStyle(letter).transform!=='none').length}})()`);
      await client.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      assert(charging.progress > 20 && charging.progress < 70, `The cancellable charge grows continuously: ${JSON.stringify(charging)}`);
      assert(charging.transform !== 'none', 'The physical leaves open during the cancellable hold');
      assert.equal(charging.route, '/', 'No route change occurs before commitment');
      assert.equal(charging.bodyPhase, 'charging', 'The transition coordinates the floating contact chip');
      assert(charging.letters > 10, 'Letters begin pulling and moving during the hold');
      assert(charging.wind >= 24, 'The hold builds layered wind');
      for (let attempt = 0; attempt < 20 && await client.evaluate(`!!document.querySelector('[data-testid="home-aperture-portal"]')`); attempt++) await delay(50);
      assert.equal(await client.evaluate(`!!document.querySelector('[role="progressbar"]')`), false, 'Leaving before 2.5 seconds cancels the sequence');
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="home-aperture-portal"]')`), false, 'A cancelled hover leaves no transition layer');
      assert.equal(await client.evaluate('location.pathname'), '/', 'Cancellation keeps the visitor on the home page');
      assert.equal(await client.evaluate('document.body.dataset.apertureTransition'), undefined, 'Cancellation restores the floating contact chip');

      await client.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
      await delay(100);
      await client.evaluate(`(() => {
        window.__apertureRevealFrames = [];
        let last = -Infinity;
        const observer = new MutationObserver(() => {
          if (document.body.dataset.apertureTransition !== 'revealing') return;
          observer.disconnect();
          const sample = now => {
            if (document.body.dataset.apertureTransition !== 'revealing') return;
            const horizon = document.querySelector('[data-testid="home-aperture-horizon"]');
            const main = document.getElementById('main-content');
            if (horizon && main && now - last >= 90) {
              const style = getComputedStyle(main);
              window.__apertureRevealFrames.push({radius:parseFloat(style.clipPath.slice(7)),hole:horizon.getBoundingClientRect().width*.28,opacity:Number(style.opacity)});
              last = now;
            }
            requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
        observer.observe(document.body, {attributes:true,attributeFilter:['data-aperture-transition']});
      })()`);
      await client.cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: position.x, y: position.y });
      for (let attempt = 0; attempt < 35 && await client.evaluate(`document.querySelector('[data-testid="home-aperture-portal"]')?.getAttribute('data-transition-phase') !== 'committed'`); attempt++) await delay(100);
      const committed = await client.evaluate(`(() => {const button=document.querySelector('[data-testid="home-aperture-button"]'),portal=document.querySelector('[data-testid="home-aperture-portal"]'),bar=document.querySelector('[role="progressbar"]'),letters=[...document.querySelectorAll('[data-portal-letter]')],gearFrames=[...document.querySelectorAll('iframe')].filter(frame=>frame.title==='Gear catalogue preview'||new URL(frame.src,location.href).pathname==='/gear'),launcher=document.querySelector('.launcher');return {button:!!button,phase:portal?.getAttribute('data-transition-phase'),route:location.pathname,busy:button?.getAttribute('aria-busy'),bar:Number(bar?.getAttribute('aria-valuenow')||0),bodyPhase:document.body.dataset.apertureTransition,launcherVisibility:launcher&&getComputedStyle(launcher).visibility,gearFrames:gearFrames.length,letterCount:letters.length}})()`);
      assert.equal(committed.phase, 'committed', 'The second stage locks in after a continuous 2.5-second hold');
      assert.equal(committed.route, '/', 'The gear route waits until the text-and-vortex stage completes');
      assert.equal(committed.busy, 'true', 'The committed phase cannot be cancelled');
      assert.equal(committed.bodyPhase, 'committed', 'The committed stage remains registered for the transition');
      if (committed.launcherVisibility) assert.equal(committed.launcherVisibility, 'hidden', 'The floating contact chip does not cover the aperture');
      assert.equal(committed.gearFrames, 0, 'The transition never creates a second gear-page instance');
      assert(committed.letterCount > 80, 'The full copy is available for the letter-by-letter animation');
      const continuity = await client.evaluate(`(() => {const samples=window.__apertureMotion,index=samples.findIndex(sample=>sample.phase==='committed');return {before:samples.slice(0,index).reverse().find(sample=>sample.phase==='charging'),after:samples[index]}})()`);
      assert(continuity.before && continuity.after, `Letter motion is sampled across commitment: ${JSON.stringify(continuity)}`);
      assert(Math.hypot(continuity.after.x-continuity.before.x,continuity.after.y-continuity.before.y)<12, `The first letter continues without jumping at commitment: ${JSON.stringify(continuity)}`);
      await delay(850);
      const movingLetters = await client.evaluate(`(() => [...document.querySelectorAll('[data-portal-letter]')].filter(letter=>Number(getComputedStyle(letter).opacity)<0.98||getComputedStyle(letter).transform!=='none').length)()`);
      assert(movingLetters > 10, `Text moves into the aperture as individual letters: ${movingLetters}`);
      const commitScreenshot = await client.cmd('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(`/tmp/dbc-home-aperture-commit-${width}.png`, Buffer.from(commitScreenshot.data, 'base64'));

      for (let attempt = 0; attempt < 50 && await client.evaluate('location.pathname') !== '/gear'; attempt++) await delay(100);
      assert.equal(await client.evaluate('location.pathname'), '/gear', 'The committed transition opens the gear route once');
      let routeReveal;
      for (let attempt = 0; attempt < 30 && !routeReveal; attempt++) {
        routeReveal = await client.evaluate(`(() => {
          const portal = document.querySelector('[data-testid="home-aperture-portal"]');
          if (portal?.dataset.transitionPhase !== 'revealing') return null;
          const body = getComputedStyle(document.body);
          const main = document.getElementById('main-content');
          return {
            iris: getComputedStyle(portal.querySelector('[data-testid="home-aperture-portal-iris"]')).opacity,
            clip: getComputedStyle(main).clipPath,
            gear: main.querySelectorAll('#gear-toolbar').length,
            start: parseFloat(body.getPropertyValue('--aperture-reveal-start')),
            end: parseFloat(body.getPropertyValue('--aperture-reveal-end')),
            x: parseFloat(body.getPropertyValue('--aperture-main-x')),
            y: parseFloat(body.getPropertyValue('--aperture-main-y')),
            horizon: portal.querySelector('[data-testid="home-aperture-horizon"]').getBoundingClientRect().width,
          };
        })()`);
        if (!routeReveal) await delay(50);
      }
      assert(routeReveal, 'The real gear route is revealed through the aperture');
      assert.equal(routeReveal.iris, '1', 'The iris persists as the gear page begins to reveal');
      assert.match(routeReveal.clip, /^circle\(/, 'The actual gear page opens through the growing aperture');
      assert.equal(routeReveal.gear, 1, 'A single real gear toolbar is present inside the iris');
      const revealBounds = routeReveal;
      assert(revealBounds.start > 4 && revealBounds.start <= revealBounds.horizon * .28 + 8, `The page starts within the expanded hole: ${JSON.stringify(revealBounds)}`);
      assert(revealBounds.end >= Math.hypot(Math.max(revealBounds.x, width - revealBounds.x), Math.max(revealBounds.y, 900 - revealBounds.y)), 'The circle eventually reaches every viewport corner');
      for (let attempt = 0; attempt < 12 && await client.evaluate('window.__apertureRevealFrames.length < 3'); attempt++) await delay(60);
      const frames = await client.evaluate('window.__apertureRevealFrames');
      assert(frames.length >= 2, `The reveal remains visible long enough to inspect: ${JSON.stringify(frames)}`);
      for (const frame of frames) assert(Number.isFinite(frame.radius) && frame.radius<=frame.hole+5, `The actual page stays inside the moving hole: ${JSON.stringify(frame)}`);
      assert(frames[frames.length-1].radius > frames[0].radius, 'The page and hole continue expanding through the reveal');
      const revealScreenshot = await client.cmd('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(`/tmp/dbc-home-aperture-reveal-${width}.png`, Buffer.from(revealScreenshot.data, 'base64'));
      assert.equal(await client.evaluate(`([...document.querySelectorAll('iframe')].filter(frame=>frame.title==='Gear catalogue preview'||new URL(frame.src,location.href).pathname==='/gear').length)`), 0, 'The revealed gear page is not duplicated in an iframe');
      for (let attempt = 0; attempt < 40 && await client.evaluate(`!!document.querySelector('[data-testid="home-aperture-portal"]')`); attempt++) await delay(100);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="home-aperture-portal"]')`), false, 'The full gear page settles after the reveal');
      assert.equal(await client.evaluate('document.querySelectorAll("#main-content #gear-toolbar").length'), 1, 'Only one real gear page remains after navigation');
      assert.equal(await client.evaluate('document.body.dataset.apertureTransition'), undefined, 'The contact chip returns after the transition');
      await client.cmd('Page.navigate', { url: process.env.DBC_TEST_URL || 'http://127.0.0.1:41902/' });
      await delay(2500);
      await client.evaluate(`document.querySelector('[data-testid="home-aperture-button"]').scrollIntoView({block:'center',behavior:'instant'})`);
      await delay(300);
      await client.evaluate(`document.querySelector('[data-testid="home-aperture-button"]').click()`);
      for (let attempt = 0; attempt < 50 && await client.evaluate('location.pathname') !== '/gear'; attempt++) await delay(100);
      assert.equal(await client.evaluate('location.pathname'), '/gear', 'Clicking the iris opens gear without waiting for the hold');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="home-aperture-portal"]')?.getAttribute('data-transition-phase')`), 'revealing', 'The click shortcut still reveals the real page through the iris');
    }
    console.log(process.env.DBC_APERTURE_LAYOUT_ONLY === '1'
      ? 'PASS aperture copy wraps by word and fits the viewport.'
      : 'PASS aligned iris, cancellable charge, letter suction, continuous vortex, single gear route, mobile/desktop reveal.');
  } finally {
    client.close();
    await fetch(`${process.env.DBC_CDP_URL || 'http://localhost:9224'}/json/close/${client.tabId}`);
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
