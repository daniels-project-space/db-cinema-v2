const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

(async () => {
  const source = path.dirname(path.dirname(require.resolve('@elevenlabs/client')));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-voice-sdk-'));
  try {
    fs.cpSync(source, root, { recursive: true });
    fs.symlinkSync(path.resolve(__dirname, '../node_modules'), path.join(root, 'node_modules'), 'dir');
    const patch = path.join(__dirname, 'patch-elevenlabs-startup.cjs');
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = spawnSync(process.execPath, [patch, root], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    }
    const { WebSocketConnection } = await import(pathToFileURL(path.join(root, 'dist/utils/WebSocketConnection.js')).href);
    const { VoiceConversation } = await import(pathToFileURL(path.join(root, 'dist/VoiceConversation.js')).href);
    const { attachConnectionToOutput } = await import(pathToFileURL(path.join(root, 'dist/utils/attachConnectionToOutput.js')).href);
    const { BaseConversation } = await import(pathToFileURL(path.join(root, 'dist/BaseConversation.js')).href);
    const socket = { addEventListener() {}, close() {}, send() {} };
    const connection = new WebSocketConnection(socket, 'synthetic', {}, {});
    const heard = [], events = [];
    let accepted = null;
    const output = { playAudio(bytes) { const actual = [...new Uint8Array(bytes)]; if (accepted && actual.join() === accepted.join()) heard.push(actual); accepted = null; }, interrupt() { events.push('interrupt'); accepted = null; }, addListener() {}, removeListener() {}, close: async () => {} };
    const input = { close: async () => {} };
    const audio = (id, value) => ({ type: 'audio', audio_event: { event_id: id, audio_base_64: Buffer.from([value]).toString('base64') } });
    connection.handleMessage(audio(1, 1));
    connection.handleMessage({ type: 'interruption', interruption_event: { event_id: 2 } });
    connection.handleMessage(audio(1, 9));
    connection.handleMessage(audio(3, 3));
    attachConnectionToOutput(connection, output);
    assert.deepEqual(heard, [], 'No buffered sound may play before the application installs its guard');
    const options = BaseConversation.getFullOptions({ onAudio: value => { accepted = [...Buffer.from(value, 'base64')]; events.push(`audio:${accepted[0]}`); }, onInterruption: () => events.push('caller-interruption') });
    const conversation = new VoiceConversation(options, connection, input, output, output, async () => {});
    const originalInterrupt = output.interrupt.bind(output);
    output.interrupt = () => originalInterrupt();
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(events, ['audio:1', 'caller-interruption', 'interrupt', 'audio:3'], 'Startup events replay in order and preserve the SDK interruption cutoff');
    assert.deepEqual(heard, [[1], [3]], 'A caller interruption still discards older audio');
    connection.handleMessage(audio(4, 4));
    assert.deepEqual(heard, [[1], [3], [4]], 'Live audio still reaches playback after startup');
    const lateConnection = new WebSocketConnection(socket, 'late-listener', {}, {});
    const late = [];
    lateConnection.onMessage(() => {});
    lateConnection.handleMessage(audio(5, 5));
    lateConnection.addListener(event => late.push(event.audio_base_64));
    assert.deepEqual(late, [Buffer.from([5]).toString('base64')], 'The SDK retains its late-listener buffering behavior');
    fs.appendFileSync(path.join(root, 'dist/utils/WebSocketConnection.js'), '\n// unexpected change\n');
    const altered = spawnSync(process.execPath, [patch, root], { encoding: 'utf8' });
    assert.notEqual(altered.status, 0, 'An unexpected SDK source must fail closed rather than receive a blind patch');
    void conversation;
    console.log('PASS real ElevenLabs 1.12 startup queue and caller interruption');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
