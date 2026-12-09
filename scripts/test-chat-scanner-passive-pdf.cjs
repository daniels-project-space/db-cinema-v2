const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createScannerServer } = require('../services/chat-scanner/scanner.cjs');
const { PDF_LIMIT, PDF_POLICY } = require('../services/chat-scanner/passive-pdf.cjs');

const binary = process.env.DBC_QPDF_TEST_BIN ?? '/usr/local/bin/qpdf';
const token = 'synthetic-private-scanner-token-32-characters';
const nonce = 'b'.repeat(32);
const now = new Date(Date.now() - 1000).toUTCString().replace(/ GMT$/, '');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function makePdf(catalogAddition = '', extraObjects = [], pages = 1) {
  const pageEntries = Array.from({ length: pages }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>');
  const kids = pageEntries.map((_, index) => `${index + 3} 0 R`).join(' ');
  const objects = [`<< /Type /Catalog /Pages 2 0 R ${catalogAddition}>>`, `<< /Type /Pages /Count ${pages} /Kids [${kids}] >>`, ...pageEntries, ...extraObjects];
  let pdf = '%PDF-1.4\n';
  const index = objects.map((object, position) => {
    const offset = pdf.length;
    pdf += `${position + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  }).join('');
  const offset = pdf.length;
  return Buffer.from(`${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${index}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
}

async function main() {
  assert.match(execFileSync(binary, ['--version'], { encoding: 'utf8' }), /^qpdf version 12\.4\.3\b/);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dbc-pdf-scanner-'));
  const tmpDir = await fs.mkdtemp('/dev/shm/dbc-passive-pdf-');
  const socketPath = path.join(dir, 'clamd.sock');
  const avScans = [];
  let simulatedRejection;
  const daemon = net.createServer(socket => {
    let buffer = Buffer.alloc(0);
    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.subarray(0, 9).toString() === 'zVERSION\0') {
        socket.end(`ClamAV 1.5.4/1234/${now}\0`);
        return;
      }
      if (buffer.subarray(0, 10).toString() !== 'zINSTREAM\0') return;
      const chunks = [];
      let position = 10;
      while (buffer.length >= position + 4) {
        const length = buffer.readUInt32BE(position);
        if (buffer.length < position + 4 + length) return;
        position += 4;
        if (!length) {
          const bytes = Buffer.concat(chunks);
          if (bytes.includes('EICAR')) socket.end('stream: Eicar-Test-Signature FOUND\0');
          else {
            avScans.push(bytes);
            socket.end(sha(bytes) === simulatedRejection ? 'stream: SyntheticFixture FOUND\0' : 'stream: OK\0');
          }
          return;
        }
        chunks.push(buffer.subarray(position, position + length));
        position += length;
      }
    });
  });
  const servers = [];
  const start = async config => {
    const service = createScannerServer({ token, socketPath, tmpDir, ...config });
    servers.push(service);
    await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
    const endpoint = `http://127.0.0.1:${service.address().port}`;
    const headers = { Authorization: `Bearer ${token}`, 'X-Scan-Nonce': nonce };
    return {
      health: () => fetch(`${endpoint}/health`, { headers }),
      scan: bytes => fetch(`${endpoint}/scan`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-Content-Sha256': sha(bytes) }, body: bytes }),
    };
  };

  try {
    await new Promise(resolve => daemon.listen(socketPath, resolve));
    const input = makePdf();
    const disabled = await start({ pdfBinary: binary });
    assert.equal((await (await disabled.health()).json()).pdfPolicy, undefined);
    assert.equal((await disabled.scan(input)).status, 422);

    const missing = await start({ pdfEnabled: true, pdfBinary: '/nonexistent/fixture-qpdf' });
    assert.equal((await (await missing.health()).json()).pdfPolicy, undefined, 'Parser failure preserves ordinary scanner readiness');
    assert.equal((await missing.scan(input)).status, 503);

    const available = await start({ pdfEnabled: true, pdfBinary: binary });
    assert.equal((await (await available.health()).json()).pdfPolicy, PDF_POLICY);
    const valid = await available.scan(input);
    assert.equal(valid.status, 200);
    const verdict = await valid.json();
    assert.equal(verdict.contentType, 'application/pdf');
    assert.equal(verdict.pdfPolicy, PDF_POLICY);
    assert.equal(verdict.sha256, sha(input));
    assert.deepEqual(avScans.at(-1), input, 'ClamAV receives the original bytes after structural validation');
    assert.equal(verdict.nonce, nonce);

    const renderer = await import('@react-pdf/renderer');
    const React = require('react');
    const { Document, Page, Text, Image, renderToBuffer } = renderer;
    const png = await require('sharp')({ create: { width: 3, height: 3, channels: 3, background: '#846b55' } }).png().toBuffer();
    const ordinary = await renderToBuffer(React.createElement(Document, null, React.createElement(Page, null,
      React.createElement(Text, { style: { fontFamily: 'Helvetica' } }, 'Synthetic rental document'),
      React.createElement(Image, { src: png, style: { width: 20, height: 20 } }))));
    assert.equal((await available.scan(ordinary)).status, 200, 'A typical generated PDF with text and a photo is accepted');
    assert.deepEqual(avScans.at(-1), ordinary);

    const file = path.join(dir, 'input.pdf');
    const encrypted = path.join(dir, 'encrypted.pdf');
    const xrefStream = path.join(dir, 'xref-stream.pdf');
    await fs.writeFile(file, input);
    execFileSync(binary, ['--encrypt', '', 'fixture-owner', '128', '--use-aes=y', '--', file, encrypted]);
    execFileSync(binary, ['--object-streams=generate', file, xrefStream]);
    const outOfPolicy = [
      ['page-opening action', makePdf('/OpenAction [3 0 R /Fit] ')],
      ['encoded action name', makePdf('/Open#41ction [3 0 R /Fit] ')],
      ['interactive form', makePdf('/AcroForm << /Fields [] >> ')],
      ['embedded-file declaration', makePdf('/Fixture 4 0 R ', ['<< /Type /EmbeddedFile /Length 0 >>\nstream\n\nendstream'])],
      ['unreferenced attachment declaration', makePdf('', ['<< /Type /Filespec >>'])],
      ['external stream reference', makePdf('/Fixture 4 0 R ', ['<< /F (synthetic.txt) /Length 0 >>\nstream\n\nendstream'])],
      ['unsupported stream encoding', makePdf('/Fixture 4 0 R ', ['<< /Filter /ASCIIHexDecode /Length 1 >>\nstream\n>\nendstream'])],
      ['over page count', makePdf('', [], 41)],
      ['over byte cap', Buffer.concat([input, Buffer.alloc(PDF_LIMIT, 32)])],
      ['nested beyond limits', makePdf(`/Fixture ${'['.repeat(45)}0${']'.repeat(45)} `)],
      ['encrypted despite empty user password', await fs.readFile(encrypted)],
      ['stream-based xref', await fs.readFile(xrefStream)],
      ['leading bytes', Buffer.concat([Buffer.from('synthetic-prefix\n'), input])],
      ['trailing bytes', Buffer.concat([input, Buffer.from('synthetic-trailer')])],
      ['malformed structure', Buffer.from('%PDF-1.7\nnot a document')],
    ];
    for (const [label, bytes] of outOfPolicy) {
      const scans = avScans.length;
      assert.equal((await available.scan(bytes)).status, 422, label);
      assert.equal(avScans.length, scans, `${label} is rejected before AV publication`);
      assert.deepEqual(await fs.readdir(tmpDir), [], `${label} leaves no temporary bytes`);
    }

    simulatedRejection = sha(input);
    assert.equal((await available.scan(input)).status, 422, 'An original-byte AV threat verdict still rejects a valid PDF');
    assert.deepEqual(avScans.at(-1), input);
    const text = await (await available.scan(Buffer.from('Synthetic plain text.'))).json();
    assert.equal(text.contentType, 'text/plain');
    assert.equal(text.pdfPolicy, undefined, 'Non-PDF verdicts do not change');
    assert.deepEqual(await fs.readdir(tmpDir), []);
    console.log('PASS QPDF 12.4.3 passive PDF policy, original-byte scanner protocol, capability fallback, format and resource bounds, and private cleanup. ClamAV protocol simulated.');
  } finally {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    if (daemon.listening) await new Promise(resolve => daemon.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.rm(dir, { recursive: true, force: true });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
