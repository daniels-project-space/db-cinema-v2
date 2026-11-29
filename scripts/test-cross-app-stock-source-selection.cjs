const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const harness = path.join(__dirname, 'test-cross-app-stock-runtime.cjs');
const env = { ...process.env };
delete env.SYNTHETIC_MANAGER_REPO;
delete env.STRIPE_TEST_SECRET_KEY;
const missing = spawnSync(process.execPath, [harness], { env, encoding: 'utf8' });
assert.notEqual(missing.status, 0);
assert.match(missing.stderr, /Set SYNTHETIC_MANAGER_REPO explicitly/);
const invalid = spawnSync(process.execPath, [harness], { env: { ...env, SYNTHETIC_MANAGER_REPO: '/nonexistent/manager-checkout' }, encoding: 'utf8' });
assert.notEqual(invalid.status, 0);
assert.match(invalid.stderr, /decline-release contract and dbcinema_shared_stock_claims table/);
console.log('PASS paired stock harness requires an explicitly selected, qualifying Manager source.');
