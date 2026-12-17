const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

const adapter = process.env.DBC_SCANNER_TEST_CONTAINER;
const engine = process.env.DBC_CLAMD_TEST_CONTAINER;
const fixtureName = /^dbc-scanner-[a-z0-9-]*test$/;
if (!fixtureName.test(adapter ?? '') || !fixtureName.test(engine ?? '') || adapter === engine) {
  throw Error('Use dedicated dbc-scanner-…test fixture containers.');
}

for (const [name, user] of [[adapter, '1000:101'], [engine, '100:101']]) {
  const item = JSON.parse(execFileSync('docker', ['inspect', '--format', '{{json .}}', name], { encoding: 'utf8' }));
  assert.equal(item.State.Running, true);
  assert.equal(item.Config.User, user);
  assert.equal(item.HostConfig.NetworkMode, 'none');
  assert.equal(item.HostConfig.ReadonlyRootfs, true);
  assert(item.HostConfig.CapDrop.includes('ALL'));
  assert(item.HostConfig.SecurityOpt.some(option => option.startsWith('no-new-privileges')));
}

async function verifyScanner() {
  const assert = require('node:assert/strict');
  const { createHash } = require('node:crypto');
  const { readdirSync } = require('node:fs');
  const { clamdCommand } = require('./scanner.cjs');
  const { checkPdfParser, PDF_POLICY } = require('./passive-pdf.cjs');
  const origin = 'http://127.0.0.1:8787';
  const nonce = 'a'.repeat(32);
  const token = process.env.CHAT_SCANNER_TOKEN;
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const send = (bytes, credential = token) => fetch(origin + '/scan', {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + credential,
      'content-type': 'application/octet-stream',
      'x-content-sha256': digest(bytes),
      'x-scan-nonce': nonce,
    },
    body: bytes,
  });
  const pdfEnabled = process.env.CHAT_SCANNER_PASSIVE_PDF === 'enabled';
  function pdf(catalogAddition = '') {
    const objects = [
      `<< /Type /Catalog /Pages 2 0 R ${catalogAddition}>>`,
      '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
    ];
    let body = '%PDF-1.4\n';
    const rows = objects.map((object, index) => {
      const offset = body.length;
      body += `${index + 1} 0 obj\n${object}\nendobj\n`;
      return `${String(offset).padStart(10, '0')} 00000 n \n`;
    });
    return Buffer.from(`${body}xref\n0 4\n0000000000 65535 f \n${rows.join('')}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`);
  }

  for (const command of ['SHUTDOWN', 'RELOAD', 'STATS']) {
    assert.match(await clamdCommand('/run/clamav/clamd.sock', command), /UNAVAILABLE/);
  }
  const health = await fetch(origin + '/health', {
    headers: { authorization: 'Bearer ' + token, 'x-scan-nonce': nonce },
  });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).pdfPolicy, pdfEnabled ? PDF_POLICY : undefined);
  const png = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).png().toBuffer();
  const good = await send(png);
  assert.equal(good.status, 200);
  assert.equal((await good.json()).verdict, 'clean');
  assert.equal((await send(png, 'wrong')).status, 403);
  assert.equal((await send(Buffer.from('%PDF-1.7\ninvalid'))).status, 422);

  const clean = pdf();
  const response = await send(clean);
  assert.equal(response.status, pdfEnabled ? 200 : 422);
  if (pdfEnabled) {
    await checkPdfParser({ binary: '/usr/local/bin/qpdf', tmpDir: '/run/scanner-tmp' });
    const verdict = await response.json();
    assert.equal(verdict.verdict, 'clean');
    assert.equal(verdict.contentType, 'application/pdf');
    assert.equal(verdict.pdfPolicy, PDF_POLICY);
    assert.equal(verdict.sha256, digest(clean));
    assert.equal(verdict.nonce, nonce);
    assert.equal((await send(pdf('/OpenAction [3 0 R /Fit] '))).status, 422);
    assert.equal((await send(Buffer.concat([clean, Buffer.from('trailing')]))).status, 422);
  }
  const eicar = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}', '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join(''));
  assert.equal((await send(eicar)).status, 422);
  assert.deepEqual(readdirSync('/run/scanner-tmp'), []);
  console.log(`PASS scanner container: real engine, current signatures, offline restrictions and passive PDF ${pdfEnabled ? 'enabled' : 'disabled'}.`);
}

const script = `(${verifyScanner.toString()})().catch(error => { console.error(error); process.exitCode = 1; });`;
process.stdout.write(execFileSync('docker', ['exec', adapter, 'node', '-e', script], { encoding: 'utf8' }));
