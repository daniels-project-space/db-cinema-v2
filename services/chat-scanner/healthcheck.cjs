const crypto = require('node:crypto');
const { readScannerToken } = require('./config.cjs');

async function main() {
  const token = readScannerToken();
  const nonce = crypto.randomBytes(16).toString('hex');
  const response = await fetch(`http://127.0.0.1:${process.env.PORT || 8787}/health`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Scan-Nonce': nonce },
    signal: AbortSignal.timeout(7000),
  });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw Error('unhealthy');
  const body = await response.json();
  const now = Date.now();
  if (body.ready !== true || body.nonce !== nonce ||
      typeof body.engine !== 'string' || !/^ClamAV [0-9][0-9.]+$/.test(body.engine) ||
      typeof body.signatureVersion !== 'string' || !/^\d+$/.test(body.signatureVersion) ||
      !Number.isSafeInteger(body.signatureUpdatedAt) ||
      body.signatureUpdatedAt > now || body.signatureUpdatedAt < now - 48 * 60 * 60 * 1000) throw Error('unhealthy');
}

main().catch(() => { process.stderr.write('chat scanner health check failed\n'); process.exitCode = 1; });
