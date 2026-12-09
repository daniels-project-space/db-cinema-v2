const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { positiveStockOccupancyDelta: delta } = load("shared/stockOccupancyDelta.ts");
const { londonRentalInstant } = load("shared/rentalWindow.ts");

const window = (itemId, start, end, quantity = 1) => ({ itemId, start, end, quantity });
assert.deepEqual(delta([window("a", 9, 13)], [window("a", 11, 15)]), [window("a", 13, 15)]);
assert.deepEqual(delta([window("a", 11, 15)], [window("a", 9, 13)]), [window("a", 9, 11)]);
assert.deepEqual(delta([window("a", 9, 13)], [window("a", 13, 15)]), [window("a", 13, 15)]);
assert.deepEqual(delta([window("a", 9, 13)], [window("a", 9, 13)]), []);
assert.deepEqual(delta([window("a", 9, 13)], [window("a", 10, 12)]), []);
assert.deepEqual(delta([window("a", 9, 15), window("a", 11, 14)], [window("a", 10, 14, 3)]),
  [window("a", 10, 11, 2), window("a", 11, 14)]);
assert.deepEqual(delta([], [window("b", 9, 12), window("a", 10, 12), window("a", 12, 14)]),
  [window("a", 10, 14), window("b", 9, 12)]);
assert.deepEqual(delta([window("a", 10, 11), window("a", 12, 13)], [window("a", 9, 14)]),
  [window("a", 9, 10), window("a", 11, 12), window("a", 13, 14)]);
for (const bad of [window("", 1, 2), window("a", 2, 1), window("a", 1, 1), window("a", 0.1, 2), window("a", 1, 3, -1)]) {
  assert.throws(() => delta([], [bad]), /Invalid physical stock/);
}
assert.throws(() => delta([], [window("a", 0, 2, Number.MAX_SAFE_INTEGER), window("a", 1, 2)]), /Invalid physical stock quantity/);

const hour = 3_600_000;
const moveAcrossClockChange = [Date.UTC(2030, 2, 30), Date.UTC(2030, 9, 26)];
for (const dayBeforeClockChange of moveAcrossClockChange) {
  const followingDay = dayBeforeClockChange + 24 * hour;
  const laterDay = followingDay + 24 * hour;
  const before = window("weekend-kit",
    londonRentalInstant(dayBeforeClockChange, "10:00"),
    londonRentalInstant(followingDay, "12:00") + hour);
  const after = window("weekend-kit",
    londonRentalInstant(followingDay, "10:00"),
    londonRentalInstant(laterDay, "12:00") + hour);
  assert.deepEqual(delta([before], [after]), [window("weekend-kit", before.end, after.end)],
    "Turnaround is already represented in the London-to-UTC stock windows");
}

const occupancy = (windows, id, at) => windows.filter(w => w.itemId === id && w.start <= at && at < w.end)
  .reduce((sum, w) => sum + w.quantity, 0);
let seed = 127;
function random(until) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return (seed >>> 8) % until;
}
for (let sample = 0; sample < 100; sample++) {
  const windows = () => Array.from({ length: random(15) }, () => {
    const start = random(10);
    return window(random(2) ? "a" : "b", start, start + 1 + random(5), 1 + random(4));
  });
  const old = windows();
  const proposed = windows();
  const held = delta(old, proposed);
  assert.deepEqual(held, delta(old.slice().reverse(), proposed.slice().reverse()), "Wire hold proof is order-independent");
  for (const id of ["a", "b"]) {
    for (let at = 0; at < 15; at++) {
      assert.equal(occupancy(old, id, at) + occupancy(held, id, at),
        Math.max(occupancy(old, id, at), occupancy(proposed, id, at)));
    }
  }
}
console.log("PASS date-move stock delta covers both schedules without counting overlap twice.");
