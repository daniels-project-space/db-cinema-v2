const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readScannerToken } = require('../services/chat-scanner/config.cjs');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-scanner-secret-'));
try {
  const token = 'synthetic-scanner-token-which-is-never-logged';
  const tokenFile = path.join(directory, 'token');
  fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
  assert.equal(readScannerToken({ CHAT_SCANNER_TOKEN_FILE: tokenFile }), token, 'Secret files accept one final newline');
  assert.equal(readScannerToken({ CHAT_SCANNER_TOKEN: token }), token, 'Direct local runs remain compatible');
  assert.throws(() => readScannerToken({ CHAT_SCANNER_TOKEN_FILE: tokenFile, CHAT_SCANNER_TOKEN: token }), /ambiguous/);
  fs.writeFileSync(tokenFile, `${token}\nextra`);
  assert.throws(() => readScannerToken({ CHAT_SCANNER_TOKEN_FILE: tokenFile }), /invalid/);
  fs.writeFileSync(tokenFile, 'too-short\n');
  assert.throws(() => readScannerToken({ CHAT_SCANNER_TOKEN_FILE: tokenFile }), /invalid/);

  const compose = fs.readFileSync(path.join(__dirname, '../services/chat-scanner/deploy/compose.yaml'), 'utf8');
  const proxy = fs.readFileSync(path.join(__dirname, '../services/chat-scanner/deploy/Caddyfile'), 'utf8');
  const dockerfile = fs.readFileSync(path.join(__dirname, '../services/chat-scanner/Dockerfile'), 'utf8');
  assert.match(compose, /clamav\/clamav:1\.5\.5@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd/);
  assert.match(compose, /FRESHCLAM_CHECKS: "4"/);
  assert.match(compose, /clamdscan, --config-file=\/etc\/clamav\/clamd\.conf, --ping=1/);
  assert.match(compose, /chat_scanner_token:\s*file:/);
  assert.match(compose, /scanner-backplane:\s+internal: true/);
  assert.doesNotMatch(compose, /CHAT_ATTACHMENTS_RELEASE_ENABLED/);
  assert.doesNotMatch(compose, /8787:\s*8787/);
  assert.doesNotMatch(compose, /3310:\s*3310/);
  assert.match(proxy, /remote_ip 216\.235\.222\.0\/24/);
  assert.match(proxy, /request>headers delete/);
  assert.match(proxy, /reverse_proxy scanner:8787/);
  assert.match(dockerfile, /HEALTHCHECK .*healthcheck\.cjs/);
  console.log('PASS scanner deployment config: secret-file token, pinned images, updater enabled, private scanner network, restricted HTTPS ingress and release gate remains off.');
} finally {
  fs.rmSync(directory, { recursive: true, force: true });
}
