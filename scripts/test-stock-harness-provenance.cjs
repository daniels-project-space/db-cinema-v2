const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { copySourceSnapshot, digestEntries, sourceEntries } = require('./lib/stockHarnessProvenance.cjs');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-provenance-'));
try {
  const source = path.join(root, 'source');
  const copied = path.join(root, 'copied');
  fs.mkdirSync(path.join(source, 'convex'), { recursive: true });
  fs.mkdirSync(copied);
  const input = path.join(source, 'convex', 'handler.ts');
  fs.writeFileSync(input, 'original');
  const hash = copySourceSnapshot(source, copied);
  assert.equal(hash, digestEntries(copied, sourceEntries));
  assert.throws(() => copySourceSnapshot(source, copied, () => fs.writeFileSync(input, 'changed')), /Source changed during snapshot/);
  fs.symlinkSync(input, path.join(source, 'convex', 'linked.ts'));
  assert.throws(() => digestEntries(source, sourceEntries), /symlink/);
  console.log('PASS stock snapshot provenance detects edits during copying and rejects symlinks.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
