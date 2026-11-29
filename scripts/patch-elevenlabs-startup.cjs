const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const directory = process.argv[2] || path.dirname(path.dirname(require.resolve('@elevenlabs/client')));
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
if (manifest.name !== '@elevenlabs/client' || manifest.version !== '1.12.0') throw new Error('Review the voice startup patch before changing the ElevenLabs client version.');
const file = path.join(directory, 'dist/utils/WebSocketConnection.js');
const original = fs.readFileSync(file, 'utf8');
const before = `    addListener(listener) {
        const hadListeners = this.outputListeners.size > 0;
        this.outputListeners.add(listener);
        if (hadListeners || this.pendingAudioEvents.length === 0) {
            return;
        }
        const pending = this.pendingAudioEvents;
        this.pendingAudioEvents = [];
        for (const event of pending) {
            listener(event);
        }
    }`;
const after = `    onMessage(callback) {
        this.onMessageCallback = callback;
        const queue = this.queue;
        this.queue = [];
        if (queue.length > 0) {
            queueMicrotask(() => queue.forEach(event => this.handleMessage(event)));
        }
    }
${before}`;
const beforeDispatch = `        super.handleMessage(parsedEvent);
        // Emit audio events to output listeners`;
const afterDispatch = `        if (!this.onMessageCallback) {
            super.handleMessage(parsedEvent);
            return;
        }
        super.handleMessage(parsedEvent);
        // Emit audio events to output listeners`;
const hash = crypto.createHash('sha256').update(original).digest('hex');
if (hash === '7ce2422029ad5d9ebce5e6f5a186361462dbb2ec70ead9cadd8b39570ed27981') process.exit(0);
const expected = '02ea60ff83c0844128d8834f59e0a127a92170388156dc7b749399c0caf370ae';
if (hash !== expected || !original.includes(before) || !original.includes(beforeDispatch)) throw new Error('Unexpected ElevenLabs SDK source; refusing the voice startup patch.');
fs.writeFileSync(file, original.replace(before, after).replace(beforeDispatch, afterDispatch));
