const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { waitForActiveNotificationWorker } = load("src/lib/waitForActiveNotificationWorker.ts");

class TrackedTarget extends EventTarget {
  constructor() { super(); this.listeners = new Map(); }
  addEventListener(type, listener, options) { super.addEventListener(type, listener, options); this.listeners.set(listener, type); }
  removeEventListener(type, listener, options) { super.removeEventListener(type, listener, options); this.listeners.delete(listener); }
}
class Worker extends TrackedTarget {
  constructor(state) { super(); this.state = state; }
  change(state) { this.state = state; this.dispatchEvent(new Event("statechange")); }
}
class Registration extends TrackedTarget {
  constructor(active = null, installing = null, waiting = null) { super(); Object.assign(this, { active, installing, waiting }); }
}

(async () => {
  const active = new Worker("activated");
  const registration = new Registration(active, new Worker("installing"), new Worker("installed"));
  await waitForActiveNotificationWorker(registration, new AbortController().signal, 20);
  assert.equal(registration.listeners.size, 0);

  const first = new Worker("installing");
  const fresh = new Registration(null, first);
  const ready = waitForActiveNotificationWorker(fresh, new AbortController().signal, 100);
  first.change("installed");
  fresh.active = first;
  first.change("activated");
  await ready;
  assert.equal(fresh.listeners.size, 0);
  assert.equal(first.listeners.size, 0);

  const delayed = new Registration();
  const delayedReady = waitForActiveNotificationWorker(delayed, new AbortController().signal, 100);
  const discovered = new Worker("installing");
  delayed.installing = discovered;
  delayed.dispatchEvent(new Event("updatefound"));
  delayed.active = discovered;
  discovered.change("activated");
  await delayedReady;
  assert.equal(delayed.listeners.size, 0);
  assert.equal(discovered.listeners.size, 0);

  const aborter = new AbortController();
  const pendingWorker = new Worker("installing");
  const pendingRegistration = new Registration(null, pendingWorker);
  const cancelled = waitForActiveNotificationWorker(pendingRegistration, aborter.signal, 100);
  aborter.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.equal(pendingRegistration.listeners.size, 0);
  assert.equal(pendingWorker.listeners.size, 0);
  const timeoutWorker = new Worker("installing");
  const timeoutRegistration = new Registration(null, timeoutWorker);
  await assert.rejects(waitForActiveNotificationWorker(timeoutRegistration, new AbortController().signal, 5), /too long/);
  assert.equal(timeoutRegistration.listeners.size, 0);
  assert.equal(timeoutWorker.listeners.size, 0);
  await assert.rejects(waitForActiveNotificationWorker(new Registration(), aborter.signal, 100), { name: "AbortError" });
  console.log("PASS notification worker readiness: active worker wins over updates, new workers activate, cancellation and timeout recover safely.");
})().catch(error => { console.error(error); process.exitCode = 1; });
