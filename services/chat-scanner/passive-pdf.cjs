const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const PDF_POLICY = 'static-pdf-v1';
const PDF_LIMIT = 5 * 1024 * 1024;
const PDF_HEADER = Buffer.from('%PDF-');
const MAX_PAGES = 40;
const MAX_OBJECTS = 6000;
const MAX_DEPTH = 32;
const SUPPORTED_FILTERS = new Set(['/FlateDecode', '/DCTDecode']);
const UNSUPPORTED_NAMES = new Set([
  '/A', '/AA', '/OpenAction', '/Action', '/Next', '/Names', '/Annots', '/Annot', '/AcroForm', '/XFA',
  '/JS', '/JavaScript', '/Launch', '/URI', '/GoToR', '/GoToE', '/SubmitForm', '/ImportData', '/Rendition',
  '/Movie', '/Sound', '/3D', '/RichMedia', '/Screen', '/Widget', '/Collection', '/Requirements',
  '/Filespec', '/EmbeddedFile', '/EmbeddedFiles', '/FileAttachment', '/AF', '/EF', '/RF', '/F',
  '/FFilter', '/FDecodeParms', '/Ref', '/OPI', '/Alternates', '/Crypt', '/Encrypt', '/EncryptMetadata',
  '/XRef', '/XRefStm', '/ObjStm', '/Prev', '/Linearized', '/Type3', '/FontFile', '/FontFile2', '/FontFile3',
  '/Metadata', '/XML', '/Form', '/PostScript', '/PS', '/Pattern', '/Shading',
]);
const TRAILER_KEYS = new Set(['/ID', '/Info', '/Root', '/Size']);
const PARSER_LIMITS = 'ulimit -t 3 && ulimit -v 131072 && ulimit -f 0 && ulimit -c 0 && ulimit -n 32 || exit 111; exec "$@"';
const execFileAsync = promisify(execFile);

class RejectedPdfError extends Error {
  constructor() { super('PDF structure is outside the supported passive format'); }
}

function normalizedName(name) {
  return name.replace(/#([\da-f]{2})/gi, (_escape, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function assertSupportedName(name) {
  const normalized = normalizedName(name);
  if (!/^\/[!-~]+$/.test(normalized) || UNSUPPORTED_NAMES.has(normalized)) throw new RejectedPdfError();
}

function assertClassicPdf(bytes) {
  if (bytes.length > PDF_LIMIT || !/^%PDF-1\.[0-7][\r\n]/.test(bytes.subarray(0, 9).toString('latin1')) ||
      bytes.indexOf(PDF_HEADER, PDF_HEADER.length) !== -1) throw new RejectedPdfError();
  const tail = bytes.subarray(-128).toString('latin1');
  const end = /(?:\r\n|\n|\r)startxref[\r\n]+(\d{1,8})[\t ]*[\r\n]+%%EOF[\t\r\n ]*$/.exec(tail);
  const xref = end ? Number(end[1]) : -1;
  if (xref < 9 || xref >= bytes.length - 16 || !/^xref[\r\n]/.test(bytes.subarray(xref, xref + 5).toString('latin1')) ||
      bytes.indexOf('startxref') !== bytes.lastIndexOf('startxref') || bytes.indexOf('%%EOF') !== bytes.lastIndexOf('%%EOF')) throw new RejectedPdfError();
}

function assertPassiveStructure(parsed) {
  if (parsed?.version !== 2 || parsed.parameters?.decodelevel !== 'none' || parsed.encrypt?.encrypted !== false ||
      !Array.isArray(parsed.pages) || parsed.pages.length < 1 || parsed.pages.length > MAX_PAGES ||
      !Array.isArray(parsed.qpdf) || parsed.qpdf.length !== 2) throw new RejectedPdfError();
  const [format, objects] = parsed.qpdf;
  if (format?.jsonversion !== 2 || !/^1\.[0-7]$/.test(format.pdfversion) || !Number.isSafeInteger(format.maxobjectid) ||
      format.maxobjectid > MAX_OBJECTS || !objects || typeof objects !== 'object' || Array.isArray(objects)) throw new RejectedPdfError();
  const trailer = objects.trailer?.value;
  const catalog = objects[`obj:${trailer?.['/Root']}`]?.value;
  if (!trailer || typeof trailer !== 'object' || Array.isArray(trailer) || !Object.keys(trailer).every(key => TRAILER_KEYS.has(key)) ||
      !Number.isSafeInteger(trailer['/Size']) || trailer['/Size'] < format.maxobjectid + 1 || trailer['/Size'] > MAX_OBJECTS + 1 ||
      catalog?.['/Type'] !== '/Catalog') throw new RejectedPdfError();
  const names = catalog['/Names'];
  const nameTree = typeof names === 'string' ? objects[`obj:${names}`]?.value : names;
  const emptyDestinations = nameTree?.['/Dests'];
  // PDFKit adds an empty destinations tree to ordinary generated documents.
  if (names !== undefined && (!emptyDestinations || Object.keys(nameTree).length !== 1 || Object.keys(emptyDestinations).length !== 1 ||
      !Array.isArray(emptyDestinations['/Names']) || emptyDestinations['/Names'].length !== 0)) throw new RejectedPdfError();

  if (!parsed.pages.every(page => /^\d{1,4} \d{1,5} R$/.test(page.object) && objects[`obj:${page.object}`]?.value?.['/Type'] === '/Page')) throw new RejectedPdfError();
  const entries = Object.entries(objects);
  if (entries.length > MAX_OBJECTS + 1) throw new RejectedPdfError();
  const pending = [];
  let totalImagePixels = 0;
  for (const [objectId, object] of entries) {
    if (objectId !== 'trailer' && !/^obj:\d{1,4} \d{1,5} R$/.test(objectId) || !object || typeof object !== 'object' || Object.keys(object).length !== 1) throw new RejectedPdfError();
    if (Object.hasOwn(object, 'value')) {
      pending.push([object.value, 0]);
      continue;
    }
    const stream = object.stream;
    if (!stream || Object.keys(stream).length !== 1 || !stream.dict || Array.isArray(stream.dict) || typeof stream.dict !== 'object') throw new RejectedPdfError();
    const dict = stream.dict;
    const type = dict['/Type'];
    const subtype = dict['/Subtype'];
    const filters = dict['/Filter'] === undefined ? [] : [dict['/Filter']].flat();
    if (filters.length > 1 || !filters.every(filter => SUPPORTED_FILTERS.has(filter))) throw new RejectedPdfError();
    if (type !== undefined || subtype !== undefined) {
      const { '/Width': width, '/Height': height } = dict;
      if ((type !== undefined && type !== '/XObject') || subtype !== '/Image' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
          width < 1 || height < 1 || width * height > 20_000_000) throw new RejectedPdfError();
      totalImagePixels += width * height;
      if (totalImagePixels > 40_000_000) throw new RejectedPdfError();
    } else if (filters.includes('/DCTDecode')) {
      throw new RejectedPdfError();
    }
    pending.push([dict, 0]);
  }

  let nodes = 0;
  while (pending.length) {
    const [value, depth] = pending.pop();
    if (++nodes > 30000 || depth > MAX_DEPTH) throw new RejectedPdfError();
    if (typeof value === 'string') {
      if (value.startsWith('/') || value.startsWith('n:')) assertSupportedName(value);
      continue;
    }
    if (value === null || typeof value !== 'object') continue;
    if (Array.isArray(value)) {
      for (const entry of value) pending.push([entry, depth + 1]);
    } else {
      for (const [key, entry] of Object.entries(value)) {
        if (key === '/Names' && (value === catalog || value === emptyDestinations)) continue;
        assertSupportedName(key);
        pending.push([entry, depth + 1]);
      }
    }
  }
}

async function validatePassivePdf(bytes, { tmpDir, binary }) {
  assertClassicPdf(bytes);
  const work = await fs.mkdtemp(path.join(tmpDir, 'pdf-'));
  try {
    const file = path.join(work, 'upload.pdf');
    await fs.writeFile(file, bytes, { mode: 0o600, flag: 'wx' });
    let result;
    try {
      result = await execFileAsync('/bin/sh', [
        '-c', PARSER_LIMITS, 'dbc-qpdf', binary, '--suppress-recovery', '--json=2', '--json-key=qpdf', '--json-key=pages',
        '--json-key=encrypt', '--json-stream-data=none', '--decode-level=none', '--global', '--parser-max-nesting=32',
        '--parser-max-errors=1', '--parser-max-container-size=6000', '--parser-max-container-size-damaged=1',
        '--max-stream-filters=1', '--', file,
      ], { cwd: work, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' }, timeout: 3500, killSignal: 'SIGKILL', maxBuffer: 768 * 1024, encoding: 'utf8' });
    } catch (error) {
      if ([2, 3, 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'].includes(error.code) || error.signal) throw new RejectedPdfError();
      throw Error('PDF parser unavailable');
    }
    if (result.stderr) throw new RejectedPdfError();
    let parsed;
    try { parsed = JSON.parse(result.stdout); } catch { throw Error('Invalid PDF parser response'); }
    assertPassiveStructure(parsed);
  } finally {
    try { await fs.rm(work, { recursive: true, force: true }); }
    catch { throw Object.assign(Error('Private temporary storage needs cleanup'), { code: 'PRIVATE_CLEANUP_FAILED' }); }
  }
}

function readinessPdf(catalogAddition = '') {
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${catalogAddition}>>`,
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>',
  ];
  let pdf = '%PDF-1.4\n';
  const index = objects.map((object, position) => {
    const offset = pdf.length;
    pdf += `${position + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  }).join('');
  const offset = pdf.length;
  return Buffer.from(`${pdf}xref\n0 4\n0000000000 65535 f \n${index}trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
}

async function checkPdfParser(config) {
  await validatePassivePdf(readinessPdf(), config);
  try { await validatePassivePdf(readinessPdf('/OpenAction [3 0 R /Fit] '), config); }
  catch (error) {
    if (error instanceof RejectedPdfError) return true;
    throw error;
  }
  throw Error('PDF parser accepted an out-of-policy readiness file');
}

module.exports = { PDF_HEADER, PDF_LIMIT, PDF_POLICY, RejectedPdfError, checkPdfParser, validatePassivePdf };
