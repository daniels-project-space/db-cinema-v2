const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const file = require.resolve('../src/lib/cartMutationQueue.ts');
const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const loaded = { exports: {} };
new Function('module', 'exports', compiled)(loaded, loaded.exports);

(async () => {
  const enqueue = loaded.exports.createCartMutationQueue();
  const order = [];
  let release;
  const first = enqueue(async () => { order.push('first-start'); await new Promise(resolve => { release = resolve; }); order.push('first-end'); return 1; });
  const failed = enqueue(async () => { order.push('second'); throw Error('failed'); });
  const third = enqueue(async () => { order.push('third'); return 3; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['first-start'], 'later actions wait for the current action');
  release();
  assert.equal(await first, 1);
  await assert.rejects(failed, /failed/);
  assert.equal(await third, 3);
  assert.deepEqual(order, ['first-start', 'first-end', 'second', 'third'], 'failure does not poison the queue');
  console.log('PASS same-provider cart action serialization and recovery; no cross-tab guarantee');
})().catch(error => { console.error(error); process.exitCode = 1; });
