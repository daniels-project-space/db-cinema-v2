const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const manager = process.env.SYNTHETIC_MANAGER_REPO;
if (!manager) throw Error('Set SYNTHETIC_MANAGER_REPO to the compatible Rental Manager checkout.');
const vitest = path.join(manager, 'node_modules/.bin/vitest');
if (!fs.existsSync(vitest)) throw Error('Rental Manager dependencies must be installed.');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-recovery-contract-'));
try {
  const fixture = path.join(temporary, 'contract.json');
  const env = { ...process.env, DBC_RECOVERY_CONTRACT_FIXTURE: fixture };
  execFileSync(process.execPath, [path.join(__dirname, 'test-paid-date-recovery.cjs')], { env, stdio: 'inherit' });
  execFileSync(vitest, ['run', 'convex/paid_date_recovery_contract.test.ts'], { cwd: manager, env, stdio: 'inherit' });
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
