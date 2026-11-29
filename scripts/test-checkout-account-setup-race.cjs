const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { runCheckoutAccountSetup } = load('shared/checkoutAccountSetup.ts');

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

(async () => {
  const response = deferred();
  const controller = new AbortController();
  let current = true;
  let uploads = 0;
  const staleRequest = runCheckoutAccountSetup({
    request: () => response.promise,
    photo: 'private-photo',
    upload: async () => { uploads++; },
    signal: controller.signal,
    isCurrent: () => current,
  });
  current = false;
  controller.abort();
  response.resolve({ challenge: 'previous-guest' });
  assert.equal(await staleRequest, 'stale');
  assert.equal(uploads, 0, 'A late setup response must not upload the previous guest photo');

  const upload = deferred();
  const uploadController = new AbortController();
  const activeRequest = runCheckoutAccountSetup({
    request: async () => ({ challenge: 'current-guest' }),
    photo: 'private-photo',
    upload: async (challenge, photo, signal) => {
      assert.equal(challenge, 'current-guest');
      assert.equal(photo, 'private-photo');
      assert.equal(signal, uploadController.signal);
      await upload.promise;
    },
    signal: uploadController.signal,
    isCurrent: () => true,
  });
  await Promise.resolve();
  uploadController.abort();
  upload.resolve();
  assert.equal(await activeRequest, 'stale', 'An aborted upload cannot report success to a different account');

  assert.equal(await runCheckoutAccountSetup({
    request: async () => ({ challenge: 'current-guest' }),
    photo: null,
    upload: async () => { throw Error('Unexpected upload'); },
    signal: new AbortController().signal,
    isCurrent: () => true,
  }), 'sent');
  assert.equal(await runCheckoutAccountSetup({
    request: async () => ({ challenge: 'current-guest' }),
    photo: 'photo',
    upload: async () => {},
    signal: new AbortController().signal,
    isCurrent: () => true,
  }), 'photo-prepared');
  await assert.rejects(runCheckoutAccountSetup({
    request: async () => ({ challenge: 'current-guest' }),
    photo: 'photo',
    upload: async () => { throw Error('Upload failed'); },
    signal: new AbortController().signal,
    isCurrent: () => true,
  }), /Upload failed/, 'Active upload errors must remain visible');
  console.log('PASS checkout account setup: stale guest responses and cancelled photo uploads cannot report success or start a cross-account upload');
})().catch(error => { console.error(error); process.exitCode = 1; });
