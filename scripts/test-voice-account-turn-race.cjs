const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const vm = require('node:vm');
const source = fs.readFileSync('src/components/gaffer/useGafferTools.ts', 'utf8');
const fragment = source.slice(source.indexOf('      setup_account: async'), source.indexOf('      offer_account: async'));
assert.ok(fragment.includes('reset_password: async'));
const code = ts.transpileModule('({'+fragment+'})', { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
let current = true, calls = 0, paths = [], resolve;
const sandbox = {
  basketActionGuard: () => { const turn = current; return () => turn && current; },
  cart: { items: [] }, cartShareSnapshot: () => ({ items: [], lines: [], signature: 'empty' }),
  currentCartShareSignature: () => 'empty', emailedCart: { current: null },
  convex: { action: () => { calls++; return new Promise(r => { resolve = r; }); } },
  api: { accountCodes: { request: 'request' } }, router: { push: path => paths.push(path) },
};
const handlers = vm.runInNewContext(code, sandbox);
(async () => {
  for (const [name, args] of [['setup_account', {email:'a@example.invalid',name:'A',phone:'123'}], ['reset_password', {email:'a@example.invalid'}]]) {
    current = false; calls = 0; paths = [];
    assert.match(await handlers[name](args), /not started/);
    assert.equal(calls, 0);
    current = true;
    const pending = handlers[name](args);
    assert.equal(calls, 1);
    current = false; resolve({challenge:'private'});
    assert.match(await pending, /caller moved on/);
    assert.deepEqual(paths, [], 'stale tool must not navigate');
    current = true;
    const valid = handlers[name](args); resolve({challenge:'private'});
    await valid;
    assert.equal(paths.length, 1, 'current turn may navigate');
  }
  console.log('PASS voice account setup/reset turn races');
})().catch(error => { console.error(error); process.exitCode = 1; });
