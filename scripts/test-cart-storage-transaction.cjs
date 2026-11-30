const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { writeCartIfUnchanged, transactCartSnapshot } = load('src/lib/cartStorageTransaction.ts');

(async () => {
  let raw = 'original';
  const storage = { getItem: () => raw, setItem: (_key, value) => { raw = value; } };
  let queue = Promise.resolve();
  const locks = { request: (_name, _options, action) => {
    const result = queue.then(action);
    queue = result.catch(() => {});
    return result;
  } };
  assert.equal(await writeCartIfUnchanged(storage, undefined, 'cart', 'original', 'unsafe'), 'unavailable');
  assert.equal(raw, 'original');
  assert.deepEqual(await Promise.all([
    writeCartIfUnchanged(storage, locks, 'cart', 'original', 'first'),
    writeCartIfUnchanged(storage, locks, 'cart', 'original', 'second'),
  ]), ['written', 'conflict']);
  assert.equal(raw, 'first');
  assert.equal(await writeCartIfUnchanged(storage, locks, 'cart', 'first', 'next'), 'written');
  assert.equal(raw, 'next');
  const values = new Map([['basket', '["one","two"]'], ['promo', 'PROMO'], ['membership', 'member']]);
  const snapshotStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const legacy = { basket: 'basket', promo: 'promo', membership: 'membership' };
  const remove = name => transactCartSnapshot(snapshotStorage, locks, 'combined', legacy, current => ({
    snapshot: { ...current, basket: JSON.stringify(JSON.parse(current.basket).filter(item => item !== name)) }, result: name,
  }));
  const results = await Promise.all([remove('one'), remove('two')]);
  assert.deepEqual(results.map(result => result.status), ['written', 'written']);
  assert.deepEqual(JSON.parse(values.get('combined')), { basket: '[]', promo: 'PROMO', membership: 'member', legacy: { basket: '["one","two"]', promo: 'PROMO', membership: 'member' } });
  await Promise.all([
    transactCartSnapshot(snapshotStorage, locks, 'combined', legacy, current => ({ snapshot: { ...current, promo: 'NEW' }, result: null })),
    transactCartSnapshot(snapshotStorage, locks, 'combined', legacy, current => ({ snapshot: { ...current, membership: 'premium' }, result: null })),
    transactCartSnapshot(snapshotStorage, locks, 'combined', legacy, current => ({ snapshot: { ...current, basket: '["three"]' }, result: null })),
  ]);
  const merged = JSON.parse(values.get('combined'));
  assert.deepEqual([merged.basket, merged.promo, merged.membership], ['["three"]', 'NEW', 'premium'], 'concurrent operations on different fields preserve all changes');
  for (const [key, original] of [['basket', '["one","two"]'], ['promo', 'PROMO'], ['membership', 'member']]) {
    values.set(key, 'legacy edit');
    const previous = values.get('combined'); let invoked = false;
    await assert.rejects(transactCartSnapshot(snapshotStorage, locks, 'combined', legacy, current => { invoked = true; return { snapshot: current, result: null }; }), /older tab/);
    assert.equal(invoked, false, `legacy ${key} conflict is rejected before the transaction callback`);
    assert.equal(values.get('combined'), previous, `legacy ${key} conflict leaves the snapshot untouched`);
    values.set(key, original);
  }
  values.set('basket', '["legacy change"]');
  const beforeLegacyConflict = values.get('combined');
  await assert.rejects(remove('one'), /older tab/);
  assert.equal(values.get('combined'), beforeLegacyConflict);
  values.set('basket', '["one","two"]');
  assert.deepEqual(await transactCartSnapshot(snapshotStorage, undefined, 'combined', legacy, () => { throw Error('must not run'); }), { status: 'unavailable' });
  values.set('combined', '{broken');
  await assert.rejects(remove('one'));
  assert.equal(values.get('combined'), '{broken');
  values.set('combined', JSON.stringify({ basket: '[]', promo: null, membership: null, legacy: { basket: '["one","two"]', promo: 'PROMO', membership: 'member' } }));
  await assert.rejects(transactCartSnapshot({ ...snapshotStorage, setItem: () => { throw Error('quota'); } }, locks, 'combined', legacy, current => ({ snapshot: current, result: true })), /quota/);
  await assert.rejects(writeCartIfUnchanged({ ...storage, setItem: () => { throw Error('quota'); } }, locks, 'cart', 'next', 'lost'), /quota/);
  assert.equal(raw, 'next');
  console.log('PASS cart storage transaction: serialized conflict, unsupported locks, same-tab update and write failure');
})().catch(error => { console.error(error); process.exitCode = 1; });
