const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await esbuild.build({ stdin: { contents: `import {transactIndexedCartSnapshot,openIndexedCartDatabase,clearIndexedCartSnapshotIfUnchanged} from './src/lib/cartIndexedTransaction';import {transactCartSnapshot} from './src/lib/cartStorageTransaction';
const legacy={basket:'basket',promo:'promo',membership:'membership'};
const database=openIndexedCartDatabase(indexedDB);
const local=${process.env.DBC_COMPARE_LOCAL_STORAGE === '1'};
window.change=async(kind,value)=>{const operation=current=>({snapshot:{...current,...(kind==='remove'?{basket:JSON.stringify(JSON.parse(current.basket).filter(item=>item!==value))}:{[kind]:value})},result:kind});return local?transactCartSnapshot(localStorage,navigator.locks,'combined',legacy,operation):transactIndexedCartSnapshot(await database,localStorage,'combined',legacy,operation)};
window.invalid=async()=>transactIndexedCartSnapshot(await database,localStorage,'combined',legacy,()=>({snapshot:{basket:12,promo:null,membership:null},result:null}));
window.throwing=async()=>transactIndexedCartSnapshot(await database,localStorage,'combined',legacy,()=>{throw Error('operation failed')});
window.clearPaid=async expected=>clearIndexedCartSnapshotIfUnchanged(await database,localStorage,'combined',legacy,expected);
window.snapshot=async()=>local?JSON.parse(localStorage.getItem('combined')):new Promise((resolve,reject)=>{const request=window.database.transaction('snapshots').objectStore('snapshots').get('combined');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});database.then(db=>window.database=db);`, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'browser', format: 'iife' });
  const server = http.createServer((request, response) => request.url === '/bundle.js' ? response.end(bundle.outputFiles[0].text) : response.end('<title>DB Cinema cart transaction fixture</title><script src="/bundle.js"></script>'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-cart-locks-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let first, second;
  try {
    let port; for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    const origin = `http://127.0.0.1:${server.address().port}`;
    first = await connect(origin);
    await first.cmd('Runtime.enable');
    for (let attempt=0; attempt<100 && !await first.evaluate('!!window.database'); attempt++) await wait(50);
    assert(await first.evaluate('!!window.database'));
    await first.evaluate(`localStorage.clear();localStorage.setItem('basket',JSON.stringify(['camera','lens']));localStorage.setItem('promo','old');localStorage.setItem('membership','standard')`);
    second = await connect(origin); await second.cmd('Runtime.enable');
    for (let attempt=0; attempt<100 && !await second.evaluate('!!window.database'); attempt++) await wait(50);
    assert(await second.evaluate('!!window.database'));
    const removals = await Promise.all([first.evaluate(`window.change('remove','camera')`), second.evaluate(`window.change('remove','lens')`)]);
    assert(removals.every(result => result.status === 'written'));
    assert.deepEqual(await first.evaluate(`window.snapshot().then(value=>JSON.parse(value.basket))`), [], `concurrent independent removals do not resurrect either line; results=${JSON.stringify(removals)}`);
    const updates = await Promise.all([first.evaluate(`window.change('promo','new')`), second.evaluate(`window.change('membership','premium')`)]);
    assert.deepEqual(await first.evaluate(`window.snapshot().then(value=>[value.promo,value.membership])`), ['new','premium'], `concurrent changes; results=${JSON.stringify(updates)}, second=${JSON.stringify(await second.evaluate(`window.snapshot()`))}`);
    if (process.env.DBC_COMPARE_LOCAL_STORAGE !== '1') {
      const prior = await first.evaluate(`window.snapshot()`);
      assert.match(await first.evaluate(`window.invalid().then(()=>'',error=>error.message)`), /safely updated/);
      assert.match(await second.evaluate(`window.throwing().then(()=>'',error=>error.message)`), /operation failed/);
      assert.deepEqual(await first.evaluate(`window.snapshot()`), prior, 'invalid and throwing operations roll back without damaging the authoritative snapshot');
      const expected = {basket: prior.basket, promo: prior.promo, membership: prior.membership};
      await second.evaluate(`window.change('basket','["new item"]')`);
      assert.equal(await first.evaluate(`window.clearPaid(${JSON.stringify(expected)})`), false, 'an old paid checkout cannot clear a changed basket');
      assert.equal((await first.evaluate(`window.snapshot()`)).basket, '["new item"]');
      const fresh = await first.evaluate(`window.snapshot()`);
      assert.equal(await first.evaluate(`window.clearPaid(${JSON.stringify(fresh)})`), true, 'an unchanged paid snapshot clears atomically');
      assert.deepEqual(await first.evaluate(`window.snapshot().then(value=>[value.basket,value.promo,value.membership])`), ['[]', null, null]);
      const empty = await first.evaluate(`window.snapshot()`);
      await Promise.all([first.evaluate(`window.clearPaid(${JSON.stringify(empty)})`), second.evaluate(`window.change('basket','["later item"]')`)]);
      assert.equal((await first.evaluate(`window.snapshot()`)).basket, '["later item"]', 'a concurrent new basket survives an older checkout clear whichever transaction wins');
      await first.evaluate(`window.change('promo','new')`);
    }
    await second.evaluate(`localStorage.setItem('basket','["legacy write"]')`);
    for (let attempt=0; attempt<100 && await first.evaluate(`localStorage.getItem('basket')`) !== '["legacy write"]'; attempt++) await wait(50);
    assert.equal(await first.evaluate(`localStorage.getItem('basket')`), '["legacy write"]');
    assert.match(await first.evaluate(`window.change('promo','unsafe').then(()=>'',error=>error.message)`), /older tab/);
    assert.equal(await first.evaluate(`window.snapshot().then(value=>value.promo)`), 'new');
    console.log('PASS isolated IndexedDB transaction prototype in two real Chrome tabs; earlier legacy writes fail closed. CartProvider is not migrated.');
  } finally {
    first?.close(); second?.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
