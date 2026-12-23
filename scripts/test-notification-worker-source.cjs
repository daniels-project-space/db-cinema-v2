const assert = require('node:assert/strict');
const fs = require('node:fs');
const { load } = require('./lib/rentalTestHarness.cjs');
const { isNotificationWorkerMessage } = load('src/lib/isNotificationWorkerMessage.ts');
const controller = {}, windowClient = {}, otherWorker = {};
assert.equal(isNotificationWorkerMessage(controller, controller), true);
assert.equal(isNotificationWorkerMessage(windowClient, controller), false);
assert.equal(isNotificationWorkerMessage(otherWorker, controller), false);
assert.equal(isNotificationWorkerMessage(null, null), false);
assert.equal(isNotificationWorkerMessage(windowClient, undefined), false);
const admin = fs.readFileSync('src/app/admin/page.tsx', 'utf8');
assert.match(admin, /if \(!isNotificationWorkerMessage\(event\.source, navigator\.serviceWorker\?\.controller\)/,
  'Admin navigation checks the message source before parsing or opening a push target');
console.log('PASS notification worker source validation.');
