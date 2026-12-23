const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { transformSync } = require('esbuild');

const source = fs.readFileSync(path.join(__dirname, '../src/components/gaffer/audioFrameOrder.ts'), 'utf8');
const compiled = transformSync(source, { loader: 'ts', format: 'cjs' }).code;
const moduleContext = { exports: {} };
vm.runInNewContext(compiled, { module: moduleContext, exports: moduleContext.exports });
const order = moduleContext.exports.createAudioFrameOrder();
const frame = (event_id, audio_base_64, start) => ({ event_id, audio_base_64,
  ...(start === undefined ? {} : { alignment: { chars: ['a'], char_start_times_ms: [start], char_durations_ms: [20] } }),
});

assert.equal(order.accept(frame(5, 'AA==', 0)), true);
assert.equal(order.accept(frame(5, 'AA==', 0)), false, 'An aligned replay is rejected');
assert.equal(order.accept(frame(5, 'AA==', 20)), true, 'Identical audio at a new position is retained');
assert.equal(order.accept(frame(5, 'AA==')), true);
assert.equal(order.accept(frame(5, 'AA==')), true, 'Unaligned silence may be a valid subsequent chunk');
assert.equal(order.accept(frame(6, 'AA==', 0)), true, 'A new event has its own positions');
assert.equal(order.accept(frame(5, 'BB==', 40)), false, 'Late audio cannot play over a newer event');
assert.equal(order.accept({ event_id: -1, audio_base_64: 'AA==' }), true, 'Unnumbered frames remain compatible');
console.log('PASS Gaffer audio frame ordering and replay regression');
