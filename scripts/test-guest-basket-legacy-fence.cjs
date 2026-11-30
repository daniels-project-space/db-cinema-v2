const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');

const filename = require.resolve('../src/lib/guestBasketLegacyFence.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded._compile(compiled, filename);
const { readLegacyBasketState, runLegacyFencedBasketOperation, LegacyBasketConflict, BasketOperationUncertain } = loaded.exports;

async function main() {
  const values = new Map([['dbc_cart_v1', '[1]'], ['dbc_promo_v1', 'CODE']]);
  const storage = { getItem: (key) => values.get(key) ?? null };
  const baseline = readLegacyBasketState(storage);
  assert.equal(await runLegacyFencedBasketOperation(storage, baseline, async () => 42), 42);
  for (const key of ['dbc_cart_v1', 'dbc_promo_v1', 'dbc_membership_selection_v1']) {
    values.set(key, 'changed');
    let invoked = false;
    await assert.rejects(runLegacyFencedBasketOperation(storage, baseline, async () => { invoked = true; }), (error) => error instanceof LegacyBasketConflict && !error.operationMayHaveCommitted);
    assert.equal(invoked, false);
    if (baseline[key === 'dbc_cart_v1' ? 'basket' : key === 'dbc_promo_v1' ? 'promo' : 'membership'] === null) values.delete(key);
    else values.set(key, baseline[key === 'dbc_cart_v1' ? 'basket' : 'promo']);
  }
  await assert.rejects(runLegacyFencedBasketOperation(storage, baseline, async () => { values.set('dbc_cart_v1', '[2]'); }), (error) => error instanceof LegacyBasketConflict && error.operationMayHaveCommitted);
  values.set('dbc_cart_v1', '[1]');
  const failure = new Error('network lost');
  await assert.rejects(runLegacyFencedBasketOperation(storage, baseline, async () => { throw failure; }), (error) => error instanceof BasketOperationUncertain && error.originalError === failure);
  console.log('Guest basket legacy conflict and uncertain-operation checks passed');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
