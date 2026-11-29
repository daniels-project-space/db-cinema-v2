const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const website = path.resolve(__dirname, '..');
const manager = process.env.SYNTHETIC_MANAGER_REPO;
if (!manager) throw Error('Set SYNTHETIC_MANAGER_REPO to the Rental Manager checkout under test.');
const vitest = path.resolve(manager, 'node_modules/.bin/vitest');
if (!fs.existsSync(vitest)) throw Error('Rental Manager dependencies must be installed.');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-paid-pending-'));
try {
  const fixture = path.join(temporary, 'pipeline.json');
  const generated = execFileSync(process.execPath, [path.join(__dirname, 'fixtures/paid-stock-pipeline.cjs'), 'items:1'], { cwd: website });
  fs.writeFileSync(fixture, generated);
  execFileSync(vitest, ['run', 'convex/dbcinema_webhook.test.ts'], {
    cwd: manager,
    env: { ...process.env, DBC_PAID_PENDING_PIPELINE: fixture },
    stdio: 'inherit',
  });
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
