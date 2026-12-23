const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");
const root = path.resolve(__dirname, ".."), workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-attachment-runtime-"));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let child, scannerServer, scannerTmp, cleaned = false;
async function cleanup() {
  if (cleaned) return;
  cleaned = true;
  if (child?.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    for (let attempt = 0; attempt < 50 && child.exitCode === null && child.signalCode === null; attempt++) await sleep(100);
    if (child.exitCode === null && child.signalCode === null) try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
  }
  if (scannerServer) { scannerServer.closeAllConnections(); await new Promise(resolve => scannerServer.close(resolve)); }
  if (scannerTmp) fs.rmSync(scannerTmp, { recursive: true, force: true });
  fs.rmSync(workspace, { recursive: true, force: true });
}
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) process.once(signal, () => cleanup().finally(() => process.exit(code)));
async function main() {
  for (const name of ["convex", "shared", "src/lib"]) fs.cpSync(path.join(root, name), path.join(workspace, name), { recursive: true });
  // This fixture tests the independent attachment HTTP route, not the unrelated
  // website API router. Keep its temporary deployment self-contained without
  // copying unrelated application routes or any deployment credentials.
  fs.mkdirSync(path.join(workspace, "src/server"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "src/server/siteDispatch.ts"), `export async function dispatchSiteRequest(){return new Response("Not available in attachment fixture", {status:404});}`);
  fs.mkdirSync(path.join(workspace, "src/components/admin"), { recursive: true });
  fs.copyFileSync(path.join(root, "src/components/admin/accountControlSearch.ts"), path.join(workspace, "src/components/admin/accountControlSearch.ts"));
  for (const name of ["package.json", "tsconfig.json"]) fs.copyFileSync(path.join(root, name), path.join(workspace, name));
  fs.symlinkSync(path.join(root, "node_modules"), path.join(workspace, "node_modules"), "dir");
  fs.rmSync(path.join(workspace, "convex/crons.ts"), { force: true });
  fs.copyFileSync(path.join(__dirname, "fixtures/chat-attachment-runtime.ts.fixture"), path.join(workspace, "convex/chat_attachment_qualify.ts"));
  const scanner = path.join(workspace, "convex/lib/chatAttachmentScanner.ts");
  const socket = process.env.DBC_CLAMD_TEST_SOCKET;
  const pdfFixture = process.env.DBC_STATIC_PDF_FIXTURE;
  if (pdfFixture && !socket) throw Error("PDF qualification requires the isolated ClamAV socket.");
  if (socket) {
    if (!socket.startsWith("/tmp/")) throw Error("A dedicated local scanner socket is required.");
    scannerTmp = fs.mkdtempSync("/dev/shm/dbc-scanner-runtime-");
    scannerServer = require("../services/chat-scanner/scanner.cjs").createScannerServer({
      token: "synthetic-isolated-scanner-token-32-characters",
      socketPath: socket,
      tmpDir: scannerTmp,
      pdfEnabled: Boolean(pdfFixture),
      pdfBinary: process.env.DBC_QPDF_TEST_BIN,
    });
    await new Promise(resolve => scannerServer.listen(0, "127.0.0.1", resolve));
    let source = fs.readFileSync(scanner, "utf8");
    const calls = [
      ["(options.fetcher ?? fetch)(endpoint, {", `(options.fetcher ?? fetch)("http://127.0.0.1:${scannerServer.address().port}/scan", {`],
      ["(config.fetcher ?? fetch)(endpoint, {", `(config.fetcher ?? fetch)("http://127.0.0.1:${scannerServer.address().port}/health", {`],
    ];
    if (calls.some(([call]) => !source.includes(call))) throw Error("The isolated scanner bridge no longer matches the application.");
    for (const [call, replacement] of calls) source = source.replace(call, replacement);
    fs.writeFileSync(scanner, source);
  } else fs.writeFileSync(scanner, `export const CHAT_ATTACHMENT_LIMIT=10*1024*1024;
export class ChatAttachmentRejectedError extends Error{}
export class ChatAttachmentScannerUnavailableError extends Error{}
export function chatAttachmentsReady(){return true;}
export async function chatAttachmentScannerHealth(){return {pdf:false};}
export async function scanChatAttachment(bytes){
  const png=bytes.length>=8&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10;
  const jpeg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const webp=bytes.length>=12&&bytes[0]===82&&bytes[1]===73&&bytes[2]===70&&bytes[3]===70&&bytes[8]===87&&bytes[9]===69&&bytes[10]===66&&bytes[11]===80;
  const contentType=png?'image/png':jpeg?'image/jpeg':webp?'image/webp':'text/plain';
  return {contentType,engine:'synthetic',signatureVersion:'fixture',signatureUpdatedAt:Date.now()};
}\n`);
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous", XDG_CONFIG_HOME: path.join(workspace, "config") };
  child = spawn(path.join(root, "node_modules/.bin/convex"), ["dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable"], { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = ""; child.stdout.on("data", data => output += data); child.stderr.on("data", data => output += data);
  for (let attempt = 0; attempt < 180 && !output.includes("Convex functions ready!") && child.exitCode === null && child.signalCode === null; attempt++) await sleep(1000);
  const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
  if (!match || !output.includes("Convex functions ready!") || !(output.includes("[Local]") || output.includes("Configured a local deployment"))) throw Error(`Isolated backend did not start: ${output.slice(-1200)}`);
  if (socket) for (const [key, value] of [["CHAT_ATTACHMENT_SCANNER_URL", "https://scanner.example.invalid/scan"], ["CHAT_ATTACHMENT_SCANNER_TOKEN", "synthetic-isolated-scanner-token-32-characters"], ["CHAT_ATTACHMENTS_RELEASE_ENABLED", "enabled"]]) execFileSync(path.join(root, "node_modules/.bin/convex"), ["env", "set", key, value], { cwd: workspace, env, stdio: "ignore" });
  // Exercise the real admin attachment route in the isolated local deployment;
  // never reuse a production credential here.
  const syntheticAdminToken = "synthetic-admin-attachment-read-token";
  execFileSync(path.join(root, "node_modules/.bin/convex"), ["env", "set", "ADMIN_TOKEN", syntheticAdminToken], { cwd: workspace, env, stdio: "ignore" });
  const client = new ConvexHttpClient(match[0]), seed = makeFunctionReference("chat_attachment_qualify:seed"), inspect = makeFunctionReference("chat_attachment_qualify:inspect");
  const fixture = await client.mutation(seed, {}), endpoint = `http://127.0.0.1:${Number(match[1]) + 1}/chat-attachment`;
  const png = await require("sharp")({ create: { width: 2, height: 2, channels: 3, background: "#abcdef" } }).png().toBuffer();
  const headers = { origin: "https://dbcinemarentals.com", authorization: "Bearer synthetic-owner", "content-type": "image/png", "x-chat-filename": "fixture.png" };
  const url = `${endpoint}?bookingId=${fixture.bookingId}&key=${"a".repeat(32)}`;
  const responses = await Promise.all([fetch(url, { method: "POST", headers, body: png }), fetch(url, { method: "POST", headers, body: png })]);
  if (!responses.some(response => response.status === 200)) {
    const failures = await Promise.all(responses.map(async response => `${response.status}: ${await response.text()}`));
    assert.fail(`Initial synthetic upload did not publish: ${failures.join(" | ")}\n${output.slice(-2200)}`);
  }
  assert(responses.every(response => [200, 409].includes(response.status)));
  assert.equal((await fetch(url, { method: "POST", headers, body: png })).status, 200);
  const different = Buffer.from(png); different[30] ^= 1;
  const changed = await fetch(url, { method: "POST", headers, body: different });
  assert.equal(changed.status, 409, "A reused key cannot report a different file as sent");
  assert.equal((await changed.json()).code, "published_upload_mismatch");
  const renamed = await fetch(url, { method: "POST", headers: { ...headers, "x-chat-filename": "another.png" }, body: png });
  assert.equal(renamed.status, 409, "A reused key cannot report a differently named attachment as sent");
  assert.equal((await renamed.json()).code, "published_upload_mismatch");
  let state = await client.query(inspect, { accountId: fixture.accountId });
  assert.equal(state.attempts.length, 1); assert.equal(state.attempts[0].status, "published"); assert.equal(state.messages.length, 1);assert.equal(state.messages[0].meta.contentType,"image/png","Published message binds the validated image type");
  const { archives, threads } = await client.query(makeFunctionReference("chat_attachment_qualify:inspectArchives"), { bookingId: fixture.bookingId });
  assert.equal(threads.length, 1);
  const linked = archives.filter(row => row.threadId === threads[0]._id);
  assert.equal(linked.length, 2, "The first real upload binds both existing cases to the new rental chat.");
  assert(linked.every(row => row.accountId === fixture.accountId), "Archiving never links another owner’s case.");
  assert.equal(threads[0].caseArchivedAt, Math.min(...linked.map(row => row.archivedAt)));
  assert.equal(archives.find(row => row.accountId === fixture.otherId).threadId, undefined);
  const download = `${endpoint}?bookingId=${fixture.bookingId}&download=${state.attempts[0]._id}`;
  const result = await fetch(download, { method: "POST", headers }); assert.equal(result.status, 200); assert.deepEqual(Buffer.from(await result.arrayBuffer()), png);
  const adminHeaders = { ...headers, authorization: `Bearer ${syntheticAdminToken}` };
  const adminDownload = `${endpoint}?admin=1&bookingId=${fixture.bookingId}&accountId=${fixture.accountId}&download=${state.attempts[0]._id}`;
  const adminResult = await fetch(adminDownload, { method: "POST", headers: adminHeaders });
  assert.equal(adminResult.status, 200, "An authenticated admin can retrieve the same rental attachment");
  assert.deepEqual(Buffer.from(await adminResult.arrayBuffer()), png, "Admin retrieval returns the integrity-checked stored bytes");
  const wrongAccountAdminDownload = `${endpoint}?admin=1&bookingId=${fixture.bookingId}&accountId=${fixture.otherId}&download=${state.attempts[0]._id}`;
  assert.equal((await fetch(wrongAccountAdminDownload, { method: "POST", headers: adminHeaders })).status, 403, "Admin download still rejects an account/booking scope mismatch");
  assert.equal((await fetch(adminDownload, { method: "POST", headers: { ...headers, authorization: "Bearer synthetic-not-admin" } })).status, 403, "A renter token cannot use the admin download route");
  const preview=`${endpoint}?bookingId=${fixture.bookingId}&preview=${state.attempts[0]._id}`;
  const previewResponse=await fetch(preview,{method:"POST",headers});assert.equal(previewResponse.status,200);assert.equal(previewResponse.headers.get("content-type"),"image/png");assert.match(previewResponse.headers.get("content-disposition"),/^inline;/);assert.match(previewResponse.headers.get("content-security-policy"),/sandbox/);assert.deepEqual(Buffer.from(await previewResponse.arrayBuffer()),png,"Authenticated preview returns the same integrity-checked bytes as download");
  assert.equal((await fetch(`${preview}&download=${state.attempts[0]._id}`,{method:"POST",headers})).status,400,"A request cannot mix preview and download modes");
  assert.equal((await fetch(download, { method: "POST", headers: { ...headers, authorization: "Bearer synthetic-other" } })).status, 403);
  assert.equal((await fetch(preview, { method: "POST", headers: { ...headers, authorization: "Bearer synthetic-other" } })).status, 403);
  assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&key=${"b".repeat(32)}`, { method: "POST", headers: { ...headers, authorization: "Bearer synthetic-other" }, body: png })).status, 403);
  const binding = makeFunctionReference("chat_attachment_qualify:setMessageBinding"), messageId = state.attempts[0].messageId;
  await client.mutation(binding, { messageId });
  assert.equal((await fetch(download, { method: "POST", headers })).status, 403, "An unbound conversation message cannot expose attachment bytes");
  assert.equal((await fetch(preview, { method: "POST", headers })).status, 403, "An unbound conversation message cannot preview attachment bytes");
  await client.mutation(binding, { messageId, attachmentId: state.attempts[0]._id });
  assert.equal((await fetch(download, { method: "POST", headers })).status, 200, "Restoring the original binding restores the original owner's access");
  assert.equal((await fetch(preview, { method: "POST", headers })).status, 200, "Restoring the original binding restores the original owner's preview");
  const note = Buffer.from("Synthetic pickup note.\\n", "utf8");
  const noteHeaders = { ...headers, "content-type": "text/plain", "x-chat-filename": "pickup.txt" };
  const noteUrl = `${endpoint}?bookingId=${fixture.bookingId}&key=${"9".repeat(32)}`;
  const noteUpload = await fetch(noteUrl, { method: "POST", headers: noteHeaders, body: note });
  if (noteUpload.status !== 200) console.error("TXT RESPONSE", await noteUpload.text(), output.slice(-3000));
  assert.equal(noteUpload.status, 200, "A clean TXT attachment is accepted with a matching scanner type");
  state = await client.query(inspect, { accountId: fixture.accountId });
  const noteAttempt = state.attempts.find(attempt => attempt.name === "pickup.txt");
  assert(noteAttempt && noteAttempt.status === "published");
  assert.equal(state.messages.find(message => message.meta?.attachmentId === noteAttempt._id)?.meta?.contentType, "text/plain");
  const noteDownload = `${endpoint}?bookingId=${fixture.bookingId}&download=${noteAttempt._id}`;
  const noteResponse = await fetch(noteDownload, { method: "POST", headers: noteHeaders });
  assert.equal(noteResponse.status, 200);
  assert.equal(noteResponse.headers.get("content-type"), "application/octet-stream");
  assert.deepEqual(Buffer.from(await noteResponse.arrayBuffer()), note);
  assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&preview=${noteAttempt._id}`, { method: "POST", headers: noteHeaders })).status, 415, "TXT downloads are not served as inline previews");
  if (pdfFixture) {
    const pdf = fs.readFileSync(pdfFixture);
    const pdfHeaders = {...headers, "content-type":"application/pdf", "x-chat-filename":"packing-list.pdf"};
    const bookingUrl = `${endpoint}?bookingId=${fixture.bookingId}`;
    const upload = await fetch(`${bookingUrl}&key=${"ab".repeat(16)}`, {method:"POST", headers:pdfHeaders, body:pdf});
    assert.equal(upload.status, 200, await upload.text());
    const published = await client.query(inspect, {accountId:fixture.accountId});
    const attempt = published.attempts.find(row => row.name === "packing-list.pdf");
    assert.equal(attempt?.pdfPolicy, "static-pdf-v1");
    const file = await fetch(`${bookingUrl}&download=${attempt._id}`, {method:"POST", headers:pdfHeaders});
    assert.equal(file.status, 200);
    assert.equal(file.headers.get("content-type"), "application/octet-stream");
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), pdf);
    assert.equal((await fetch(`${bookingUrl}&preview=${attempt._id}`, {method:"POST", headers:pdfHeaders})).status, 415);
  }
  if (socket) {
    const eicar = Buffer.from(['X5O!P%@AP[4\\PZX54(P^)7CC)7}', '$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join(''));
    const data = Buffer.concat([Buffer.from('Comment\0'), eicar]), type = Buffer.from('tEXt'), chunk = Buffer.alloc(data.length + 12);
    chunk.writeUInt32BE(data.length, 0); type.copy(chunk, 4); data.copy(chunk, 8);
    let crc = 0xffffffff; for (const byte of Buffer.concat([type, data])) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; }
    chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
    const infected = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
    assert.equal(await require('../services/chat-scanner/scanner.cjs').clamdCommand(socket, 'INSTREAM', infected), 'stream: OK', 'The engine alone misses this harmless signature inside PNG metadata');
    assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&key=${"e".repeat(32)}`, { method: "POST", headers, body: infected })).status, 422, "PNG metadata cannot bypass structural validation");
    for (const [format, contentType, key] of [['jpeg','image/jpeg','f'],['webp','image/webp','1']]) {
      const clean = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#abcdef' } }).toFormat(format).toBuffer();
      let hidden;
      if (format === 'jpeg') {
        const payload = Buffer.concat([Buffer.from('XMP\0'), eicar]), marker = Buffer.alloc(4);
        marker[0] = 255; marker[1] = 0xed; marker.writeUInt16BE(payload.length + 2, 2);
        hidden = Buffer.concat([clean.subarray(0, 2), marker, payload, clean.subarray(2)]);
      } else {
        const marker = Buffer.alloc(8); marker.write('XMP ', 0); marker.writeUInt32LE(eicar.length, 4);
        hidden = Buffer.concat([clean, marker, eicar, Buffer.alloc(eicar.length % 2)]); hidden.writeUInt32LE(hidden.length - 8, 4);
      }
      assert.equal(await require('../services/chat-scanner/scanner.cjs').clamdCommand(socket, 'INSTREAM', hidden), 'stream: OK', `The engine alone misses ${format} metadata`);
      const fileHeaders = { ...headers, 'content-type': contentType, 'x-chat-filename': `fixture.${format}` };
      assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&key=${key.repeat(32)}`, { method: 'POST', headers: fileHeaders, body: hidden })).status, 422, `${format} metadata cannot bypass structural validation`);
      const cleanKey = format === 'jpeg' ? '2' : '3';
      assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&key=${cleanKey.repeat(32)}`, { method: 'POST', headers: fileHeaders, body: clean })).status, 200, `A clean ${format} can be sent`);
    }
    const appended = Buffer.concat([png, Buffer.from("EICAR synthetic trailing payload")]);
    assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&key=${"c".repeat(32)}`, { method: "POST", headers, body: appended })).status, 422, "The real scanner rejects malformed trailing content");
    const encrypted = path.join(workspace, "encrypted.pdf");
    execFileSync("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pdfwrite", "-sOwnerPassword=fixture-owner", "-sUserPassword=fixture-user", `-sOutputFile=${encrypted}`, "-c", "/Helvetica findfont 12 scalefont setfont 50 700 moveto (Synthetic fixture) show showpage"]);
    assert.equal((await fetch(`${endpoint}?bookingId=${fixture.bookingId}&key=${"d".repeat(32)}`, { method: "POST", headers: { ...headers, "content-type": "application/pdf", "x-chat-filename": "encrypted.pdf" }, body: fs.readFileSync(encrypted) })).status, pdfFixture ? 422 : 415, "Encrypted documents cannot enter chat");
  }
  let replayLimited = false;
  for (let attempt = 0; attempt < 15; attempt++) {
    const response = await fetch(url, { method: "POST", headers, body: png });
    if (response.status === 403) { replayLimited = true; break; }
    assert.equal(response.status, 200);
  }
  assert(replayLimited, "Published-upload retries are rate-limited before reading another body");
  state = await client.query(inspect, { accountId: fixture.accountId }); assert.equal(state.messages.length, (socket ? 4 : 2) + (pdfFixture ? 1 : 0));
  const expiringBooking = await client.mutation(makeFunctionReference("chat_attachment_qualify:seedRetentionRental"), { accountId: fixture.accountId });
  const expiringRoute = `${endpoint}?bookingId=${expiringBooking}`;
  const expiringUpload = await fetch(`${expiringRoute}&key=${"5".repeat(32)}`, { method: "POST", headers, body: png });
  assert.equal(expiringUpload.status, 200, await expiringUpload.text());
  const transferBooking = await client.mutation(makeFunctionReference("chat_attachment_qualify:seedRetentionRental"), { accountId: fixture.accountId });
  const transferRoute = `${endpoint}?bookingId=${transferBooking}`;
  const originalOwnerUpload = await fetch(`${transferRoute}&key=${"6".repeat(32)}`, { method: "POST", headers, body: png });
  assert.equal(originalOwnerUpload.status, 200, await originalOwnerUpload.text());
  await client.mutation(makeFunctionReference("chat_attachment_qualify:transferArchivedRental"), {
    bookingId: transferBooking, previousAccountId: fixture.accountId, nextAccountId: fixture.otherId,
  });
  const nextOwnerHeaders = { ...headers, authorization: "Bearer synthetic-other" };
  const newOwnerUpload = await fetch(`${transferRoute}&key=${"7".repeat(32)}`, { method: "POST", headers: nextOwnerHeaders, body: png });
  assert.equal(newOwnerUpload.status, 200, await newOwnerUpload.text());
  const transferThreads = await client.query(makeFunctionReference("chat_attachment_qualify:inspectArchives"), { bookingId: transferBooking });
  assert(transferThreads.threads.find(thread => thread.accountId === fixture.accountId)?.caseArchivedAt > 0);
  assert.equal(transferThreads.threads.find(thread => thread.accountId === fixture.otherId)?.caseArchivedAt, undefined);
  const expireRentalFiles = makeFunctionReference("chat_attachment_qualify:expireRentalFiles");
  await client.mutation(expireRentalFiles, { bookingId: fixture.bookingId });
  await client.mutation(expireRentalFiles, { bookingId: expiringBooking });
  await client.mutation(expireRentalFiles, { bookingId: transferBooking });
  let expired, newOwnerFile;
  for (let attempt = 0; attempt < 50; attempt++) {
    state = await client.query(inspect, { accountId: fixture.accountId });
    expired = state.attempts.find(row => row.bookingId === expiringBooking);
    const newOwnerState = await client.query(inspect, { accountId: fixture.otherId });
    newOwnerFile = newOwnerState.attempts.find(row => row.bookingId === transferBooking);
    if (expired?.status === "removed" && newOwnerFile?.status === "removed") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(expired?.status, "removed", "Real scheduled retention removes ordinary files after rental closure.");
  assert.equal(expired.storageId, undefined);
  assert.equal(state.messages.find(message => message._id === expired.messageId)?.meta.kind, "attachment_removed");
  assert.equal(newOwnerFile?.status, "removed", "The prior renter's case cannot permanently retain the new renter's file");
  const archivedOwnerFile = state.attempts.find(row => row.bookingId === transferBooking);
  assert.equal(archivedOwnerFile?.status, "published", "The archived prior renter's file survives the same scheduled sweep");
  assert.equal((await fetch(`${transferRoute}&download=${archivedOwnerFile._id}`, { method: "POST", headers: nextOwnerHeaders })).status, 403, "The new renter cannot download the prior renter's archived evidence");
  assert.equal((await fetch(download, { method: "POST", headers })).status, 200, "The same sweep preserves permanent case evidence.");
  await client.mutation(makeFunctionReference("chat_attachment_qualify:expireSession"), {});
  assert.equal((await fetch(download, { method: "POST", headers })).status, 403, "An expired renter session cannot download an existing file");
  console.log(`PASS isolated local Convex attachment upload, atomic publication, content-bound retry, byte-exact download and cross-account denial. Scanner: ${socket ? "real isolated ClamAV and adapter via test-only loopback" : "synthetic"}; readiness gate is test-only. No production data or providers.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(cleanup);
