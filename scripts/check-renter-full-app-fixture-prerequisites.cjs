const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
for (const required of [
  'node_modules/.bin/convex', 'node_modules/.bin/next', 'src/app/account/page.tsx',
  'src/components/account/AccountProvider.tsx', 'src/app/fonts.css', 'public/fonts',
]) assert(fs.existsSync(path.join(root, required)), `Missing local fixture prerequisite: ${required}`);

const binaries = '/root/.cache/convex/binaries';
assert(fs.existsSync(binaries) && fs.readdirSync(binaries).some(name =>
  /^precompiled-[\w.-]+$/.test(name) && fs.existsSync(path.join(binaries, name, 'convex-local-backend'))),
  'A cached local Convex backend is required; this fixture must not download one.');

const check = spawnSync('unshare', ['-n', 'sh', '-c',
  'ip link set lo up && test "$(ip -o link show | wc -l)" -eq 1 && ip -o -4 addr show lo | grep -q "127.0.0.1/8"'],
  { encoding: 'utf8', env: { PATH: process.env.PATH }, timeout: 10000 });
assert.equal(check.status, 0, `A loopback-only network namespace is required: ${check.stderr || check.error || ''}`);

console.log('PASS local full-app fixture prerequisites: cached Convex, Next, vendored fonts and loopback-only network namespace.');
console.log('INCOMPLETE: this preflight does not start Next or Convex, seed a session, test CSP, or produce screenshots.');
