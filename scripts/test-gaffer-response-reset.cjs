const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const esbuild = require('esbuild');

const file = path.join(__dirname, '../src/components/gaffer/responseTurnGate.ts');
const compiled = esbuild.transformSync(fs.readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs' }).code;
const moduleContext = { exports: {} };
vm.runInNewContext(compiled, { module: moduleContext, exports: moduleContext.exports });
const gate = moduleContext.exports.createResponseTurnGate();

assert.equal(gate.noteCallerTurn({ event_id: 1 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 2 }, true), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 2 }, true), false,
  'A replay of the same anonymous start is ignored');
assert.equal(gate.suppressAudio, false, 'A duplicate start must not silence the answer already playing');
assert.equal(gate.isAmbiguous, false, 'A duplicate start is not an overlapping answer');
assert.equal(gate.acceptPart({ type: 'delta', event_id: 3, text: 'I can help.' }, true), true);
assert.equal(gate.acceptMessage({ event_id: 4, message: 'I can help.' }, true), true,
  'The original answer remains usable after a replay');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 10 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 12, response_id: 'active' }, true), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 11, response_id: 'delayed' }, true), false);
assert.equal(gate.suppressAudio, false, 'A delayed older start cannot interrupt the newer answer');
assert.equal(gate.isAmbiguous, false, 'An ordered stale event is not an overlapping response');
assert.equal(gate.acceptPart({ type: 'start', event_id: 12 }, true), false);
assert.equal(gate.suppressAudio, false, 'An anonymous replay of the active start must not mute speech');
assert.equal(gate.acceptPart({ type: 'delta', event_id: 13, response_id: 'active', text: 'Still speaking.' }, true), true);
assert.equal(gate.acceptMessage({ event_id: 14, message: 'Still speaking.' }, true), true);
gate.reset();
assert.equal(gate.noteCallerTurn({event_id:15}),true);
assert.equal(gate.acceptPart({type:'start',event_id:16,response_id:'speaking'},true),true);
assert.equal(gate.acceptPart({type:'start',event_id:17,response_id:'overlapping'},true),false);
assert.equal(gate.canPlayAudio({event_id:18,response_id:'overlapping'}),false,'The identified competing answer cannot play');
assert.equal(gate.canPlayAudio({event_id:19}),false,'An uncorrelated frame remains suppressed after a competing answer');
assert.equal(gate.canPlayAudio({event_id:20,response_id:'speaking'}),true,'The same identified spoken answer continues after a second start');
gate.reset();
assert.equal(gate.acceptPart({ type: 'start', event_id: 1 }, true), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 2 }, true), false);
assert.equal(gate.isAmbiguous, true);
gate.reset();
assert.equal(gate.isAmbiguous, false, 'A new connection must not inherit an ambiguous response');
assert.equal(gate.acceptMessage({ event_id: 1, message: 'Hello' }, true), true,
  'A new connection accepts a final-only provider response');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 20 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 21, response_id: 'current' }, true), true);
assert.equal(gate.interrupt({ event_id: 19, response_id: 'previous' }), false,
  'A delayed interruption from an older turn must not close the current answer');
assert.equal(gate.interrupt({ event_id: 22, response_id: 'previous' }), false,
  'An interruption tied to a different response must not close the current answer');
assert.equal(gate.acceptPart({ type: 'delta', event_id: 22, response_id: 'current', text: 'Still speaking' }), true);
assert.equal(gate.interrupt({ event_id: 23, response_id: 'current' }), true,
  'A current interruption still stops the answer');
assert.equal(gate.hasActiveResponse, false);
assert.equal(gate.canInterrupt({ event_id: 22 }), false,
  'An interruption older than the most recent response start is rejected before provider audio state changes');
assert.equal(gate.canInterrupt({ event_id: 23 }), false,
  'A duplicate interruption cannot flush the audio again');
assert.equal(gate.noteCallerTurn({event_id:24}),true);
assert.equal(gate.acceptPart({type:'start',event_id:25,response_id:'replacement'},true),true);
assert.equal(gate.canPlayAudio({event_id:24}),false,'An older audio chunk cannot play over the replacement');
assert.equal(gate.canPlayAudio({event_id:26,response_id:'current'}),false,'A closed response cannot resume by using a newer chunk ID');
assert.equal(gate.canPlayAudio({event_id:26,response_id:'replacement'}),true);
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 40 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 41, response_id: 'old-answer' }, true), true);
gate.complete();
assert.equal(gate.noteCallerTurn({ event_id: 42 }), true);
assert.equal(gate.canInterrupt({ response_id: 'old-answer' }), false,
  'An identified interruption for a closed response cannot interrupt a new caller turn even without an event ID');
assert.equal(gate.acceptPart({ type: 'start', event_id: 43, response_id: 'new-answer' }, true), true);
assert.equal(gate.interrupt({ response_id: 'new-answer' }), true,
  'An identified interruption of the current response remains allowed without an event ID');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 30 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 31, response_id: 'spoken-response' }, true), true);
assert.equal(gate.acceptPart({ type: 'delta', event_id: 32, response_id: 'spoken-response', text: 'I will check the dates.' }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 33, response_id: 'overlapping-final-only' }, false), false);
assert.equal(gate.acceptMessage({ event_id: 34, message: 'The booking has been cancelled.' }, false), false,
  'A final-only overlapping response without an ID cannot replace the active spoken transcript');
assert.equal(gate.acceptMessage({ event_id: 35, message: 'I will check the dates.' }, false), true,
  'The matching active response transcript remains acceptable after an overlapping start');
gate.reset();
assert.equal(gate.acceptPart({ type: 'start', event_id: 1 }, true), true);
assert.equal(gate.interrupt(), true, 'An unlabelled provider interruption preserves caller barge-in');
assert.equal(gate.suppressAudio, true, 'An interruption cannot leak replacement audio before a new caller turn');
assert.equal(gate.noteCallerTurn({ event_id: 2 }), true);
assert.equal(gate.suppressAudio, true, 'A caller turn does not unsuppress delayed audio before its response starts');
assert.equal(gate.acceptPart({ type: 'start', event_id: 3, response_id: 'replacement' }, true), true);
assert.equal(gate.suppressAudio, false, 'An accepted replacement response start re-enables spoken audio');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 200 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 199, response_id: 'late-prior-turn' }, true), false,
  'An out-of-order response start from before the latest caller turn cannot open a stale conclusion');
assert.equal(gate.hasActiveResponse, false, 'Rejecting a stale start leaves the current turn available to answer');
assert.equal(gate.acceptPart({ type: 'start', event_id: 200, response_id: 'same-turn-response' }, true), true,
  'A provider response sharing the caller turn event ID remains valid');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 300 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 301, response_id: 'interrupted' }, true), true);
assert.equal(gate.acceptPart({ type: 'delta', event_id: 302, response_id: 'interrupted', text: 'Please try again.' }), true);
assert.equal(gate.interrupt({ event_id: 303, response_id: 'interrupted' }), true);
assert.equal(gate.noteCallerTurn({ event_id: 304 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 305, response_id: 'new-answer' }, true), true);
assert.equal(gate.acceptPart({ type: 'delta', event_id: 306, response_id: 'new-answer', text: 'Please try again.' }), true);
assert.equal(gate.acceptMessage({ event_id: 307, message: 'Please try again.' }, true), true,
  'A new spoken response may legitimately repeat the text of an interrupted response');
gate.complete();
assert.equal(gate.noteCallerTurn({ event_id: 308 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 309, response_id: 'another-answer' }, true), true);
assert.equal(gate.acceptPart({ type: 'delta', event_id: 310, response_id: 'another-answer', text: 'I will check' }), true);
assert.equal(gate.acceptMessage({ event_id: 311, message: 'I will check.' }, true), true,
  'Old interrupted text must not reject a later final transcript with harmless formatting differences');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 400 }), true);
assert.equal(gate.acceptPart({ type: 'start', response_id: 'current-without-event-id' }, true), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 399, response_id: 'earlier-answer' }, true), false);
assert.equal(gate.suppressAudio, false, 'A provably stale start must not mute an active answer whose start lacked an event ID');
gate.reset();
assert.equal(gate.noteCallerTurn({ event_id: 500 }), true);
assert.equal(gate.acceptPart({ type: 'start', event_id: 505, response_id: 'current' }, true), true);
assert.equal(gate.acceptPart({ type: 'stop', event_id: 504, response_id: 'current' }, true), false,
  'Even a matching response ID cannot finish the current stream before its start');
assert.equal(gate.acceptPart({ type: 'delta', event_id: 506, response_id: 'current', text: 'Still checking.' }, true), true);
gate.reset();
assert.equal(gate.noteCallerTurn({event_id: 600}), true);
assert.equal(gate.acceptPart({type: 'start', response_id: 'new-without-event-id'}, true), true);
assert.equal(gate.canPlayAudio({event_id: 599}), false,
  'Delayed anonymous audio cannot cross the caller boundary when the new start omits its event ID');
assert.equal(gate.canPlayAudio({event_id: 600}), true, 'Audio at the current caller boundary is allowed');
assert.equal(gate.interrupt({event_id: 605, response_id: 'new-without-event-id'}), true);
assert.equal(gate.acceptPart({type: 'start', response_id: 'next-without-event-id'}, true), true);
assert.equal(gate.canPlayAudio({event_id: 604}), false,
  'Delayed audio cannot cross an interruption boundary when the new start omits its event ID');
assert.equal(gate.canPlayAudio({event_id: 605}), true);
console.log('Gaffer response reset regression passed');
