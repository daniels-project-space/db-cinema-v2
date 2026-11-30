const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");

const accounts = load("convex/accounts.ts");
const now = Date.now();
const sessions = Array.from({ length: 205 }, (_, index) => ({ _id: `expired-${index}`, expiresAt: now - 10000 }));
sessions.push({ _id: "legacy" }, { _id: "legacy-null", expiresAt: null }, { _id: "future", expiresAt: now + 86400000 });
const jobs = [];
const limits = [];
const ctx = {
  db: {
    query(table) {
      assert.equal(table, "sessions");
      let minimum;
      let maximum;
      return {
        withIndex(index, filter) {
          assert.equal(index, "by_expiry");
          const range = {
            gte(field, value) { assert.equal(field, "expiresAt"); minimum = value; return range; },
            lt(field, value) { assert.equal(field, "expiresAt"); maximum = value; return range; },
          };
          filter(range);
          return this;
        },
        async take(limit) {
          limits.push(limit);
          return sessions.filter(row => typeof row.expiresAt === "number" && row.expiresAt >= minimum && row.expiresAt < maximum).slice(0, limit);
        },
      };
    },
    async delete(id) {
      const index = sessions.findIndex(row => row._id === id);
      assert.notEqual(index, -1, "a batch must not delete the same session twice");
      sessions.splice(index, 1);
    },
  },
  scheduler: { async runAfter(delay, reference, args) { jobs.push({ delay, reference: String(reference), args }); } },
};

(async () => {
  let result = await accounts.sweepExpiredSessions.handler(ctx, {});
  assert.equal(result.swept, 100);
  assert.equal(jobs.length, 1, "a full batch schedules exactly one continuation");
  while (jobs.length) {
    const job = jobs.shift();
    assert.equal(job.delay, 0);
    assert.match(job.reference, /accounts\.sweepExpiredSessions/);
    result = await accounts.sweepExpiredSessions.handler(ctx, job.args);
    assert(jobs.length <= 1, "each invocation schedules at most one continuation");
  }
  assert.equal(result.swept, 5);
  assert.deepEqual(limits, [100, 100, 100]);
  assert.deepEqual(sessions.map(row => row._id), ["legacy", "legacy-null", "future"]);
  assert.equal((await accounts.sweepExpiredSessions.handler(ctx, {})).swept, 0, "a replay after cleanup is harmless");
  assert.equal(jobs.length, 0);
  sessions.push(...Array.from({ length: 100 }, (_, index) => ({ _id: `boundary-${index}`, expiresAt: now - 10000 })));
  assert.equal((await accounts.sweepExpiredSessions.handler(ctx, {})).swept, 100);
  assert.equal(jobs.length, 1, "an exactly full batch checks once for more work");
  assert.equal((await accounts.sweepExpiredSessions.handler(ctx, jobs.shift().args)).swept, 0);
  assert.equal(jobs.length, 0, "an empty continuation must not spin");
  console.log("PASS account session cleanup: bounded continuation, expired removal, and legacy/future preservation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
