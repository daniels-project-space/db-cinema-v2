const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { voicePublicContext } = load('src/components/gaffer/voiceDisclosure.ts');
const structuredAddresses = voicePublicContext({
  address: 'Apartment 9, 44 Acacia Crescent, London',
  deliveryAddress: 'Flat 9, 44 Acacia Crescent, London',
  pickupAddressLine1: '44 Acacia Crescent',
  handoverDetails: { address: 'Unit 9, Acacia Industrial Estate' },
  customerAddress: 'Unit 9, Acacia Industrial Estate',
  deliveryPostcode: 'SW1A 1AA',
  customerPhone: '+44 7000 222222',
});
assert.doesNotMatch(JSON.stringify(structuredAddresses), /Acacia|Industrial Estate/, 'structured addresses cannot be passed to voice without authenticated handover');
assert.equal(structuredAddresses.deliveryPostcode, 'SW1A 1AA', 'caller-provided delivery postcode remains usable');
assert.equal(structuredAddresses.customerPhone, '+44 7000 222222', 'caller-provided callback phone remains usable');
for (const addressText of [
  'I live at 44 Acacia Crescent', 'Send it to 12 Elm Mews please',
  'The address is Flat 9, 44 Acacia Gardens', 'Delivery address: Unit 9, Acacia Industrial Estate',
]) {
  assert.doesNotMatch(voicePublicContext(addressText), /44 Acacia|12 Elm|Unit 9|Industrial Estate/i,
    'address prose cannot re-enter voice context without authenticated handover');
}
const { createCallMemory } = load('src/components/gaffer/callMemory.ts');
const privateText = 'Meet outside Waterstones at The Grand Building, WC2N 5EJ. Call +44 7933 019849. https://maps.app.goo.gl/example';
const unsafe = /waterstones|grand building|wc2n\s*5ej|7933\s*019849|maps\.app\.goo\.gl/i;
const result = voicePublicContext({ nested: [{ result: privateText }], item: 'Sony FX3', dates: '20–21 November' });
assert.doesNotMatch(JSON.stringify(result), unsafe, 'tool outputs and nested context cannot carry gated handover details');
assert.equal(result.item, 'Sony FX3');
assert.equal(result.dates, '20–21 November');
assert.doesNotMatch(voicePublicContext('Pickup postcode: W C 2 N 5 E J'), /W C 2 N 5 E J/i, 'Spelled-out pickup postcodes cannot re-enter voice context');
const future = voicePublicContext({ rental: { exactPickupAddress: '13 Different Road', pickupMapUrl: 'https://example.invalid/directions', collectionInstructions: 'Use the blue door', supportPhone: '+44 7000 111111', pickupArea: 'Trafalgar Square', deliveryPostcode: 'SW1A 1AA', customerPhone: '+44 7000 222222' } });
assert.doesNotMatch(JSON.stringify(future), /13 Different Road|example\.invalid\/directions|blue door|7000 111111/, 'sensitive fields stay private if business details change');
assert.equal(future.rental.pickupArea, 'Trafalgar Square');
assert.equal(future.rental.deliveryPostcode, 'SW1A 1AA', 'the renter-provided delivery postcode remains usable for a quote');
assert.equal(future.rental.customerPhone, '+44 7000 222222', 'a renter phone field is not confused with the hidden team number');
const structuredContact = voicePublicContext({ nested: [{ deliveryPostcode: ' SW1A 1AA ', 'Customer Phone': ' +44 7000 222222 ' }, { deliveryPostcode: ' EC1A 1BB ', 'Customer Phone': ' +44 7111 333333 ' }] });
assert.deepEqual(structuredContact.nested[0], { deliveryPostcode: ' SW1A 1AA ', 'Customer Phone': ' +44 7000 222222 ' }, 'structured renter contact retains its original formatting');
assert.deepEqual(structuredContact.nested[1], { deliveryPostcode: ' EC1A 1BB ', 'Customer Phone': ' +44 7111 333333 ' }, 'nested delivery and customer fields remain available to Gaffer');

const changedLocation = voicePublicContext({ businessAddress: 'Studio North', meetingPlace: 'The Blue Gallery', pickupLandmark: 'The Old Cinema', collectionLocation: 'North entrance', pickupArea: 'Trafalgar Square' });
assert.doesNotMatch(JSON.stringify(changedLocation), /Studio North|Blue Gallery|Old Cinema|North entrance/, 'structured handover details stay hidden even when a changed address has no postcode or street number');
assert.equal(changedLocation.pickupArea, 'Trafalgar Square');
const changedProse = voicePublicContext('Pickup at 13 Different Road, EC1A 1BB. Call +44 7000 111111. Meet outside the Blue Cafe.');
assert.doesNotMatch(changedProse, /13 Different Road|EC1A 1BB|7000 111111|Blue Cafe/, 'changed UK pickup details embedded in prose are filtered');
assert.match(voicePublicContext('Pickup is in Trafalgar Square.'), /Trafalgar Square/, 'the general collection area remains usable');
for (const phrase of ['Our collection point is Waterstones.', 'The pickup location: Waterstones.', 'Return spot = Waterstones.']) {
  assert.doesNotMatch(voicePublicContext(phrase), /Waterstones/i, 'named meeting points in prose cannot reach voice');
  assert.doesNotMatch(load('shared/pickupLocation.ts').redactPickupDisclosureText(phrase), /Waterstones/i, 'named meeting points in prose cannot reach chat');
}
assert.match(voicePublicContext('Our collection point is in Trafalgar Square.'), /Trafalgar Square/, 'the public area remains available in a location statement');
assert.match(voicePublicContext('The Sony FX3 costs £47 for 20–21 November.'), /Sony FX3.*£47.*20–21 November/, 'equipment, pricing and dates survive filtering');
const memory = createCallMemory();
memory.add('ai', privateText);
memory.add('user', `Earlier message said: ${privateText}`);
memory.add('tool', JSON.stringify({ args: privateText, result: 'Sony FX3' }));
memory.add('user', 'I need the FX3 on 20 November.');
memory.add('user', 'My delivery postcode is SW1A 1AA, and my callback phone number is +44 7000 222222.');
assert.doesNotMatch(memory.context(), unsafe, 'reconnect history cannot reintroduce prior gated details');
assert.match(memory.context(), /FX3 on 20 November/, 'normal booking context survives reconnect');
assert.match(memory.context(), /Caller-provided delivery postcode: SW1A 1AA/);
assert.match(memory.context(), /Caller-provided callback phone: \+44 7000 222222/);
memory.add('user', 'Pickup postcode: WC2N 5EJ. Call +44 7933 019849.');
assert.doesNotMatch(memory.context(), unsafe, 'unlabeled pickup and team contact details cannot re-enter reconnect history');
assert.deepEqual(load('src/components/gaffer/voiceDisclosure.ts').callerProvidedContactContext('My delivery postcode is SW1A 1AA and my callback phone number is +44 7000 222222.'), ['Caller-provided delivery postcode: SW1A 1AA', 'Caller-provided callback phone: +44 7000 222222'], 'explicit caller-owned quote and callback fields survive the generic transcript redactor');

const promptedContact = createCallMemory();
promptedContact.add('ai', 'What delivery postcode should I use to price the courier?');
promptedContact.add('user', 'SW1A 1AA');
promptedContact.add('ai', 'What phone number should the team use to call you?');
promptedContact.add('user', '+44 7000 222222');
assert.match(promptedContact.context(), /Caller-provided delivery postcode: SW1A 1AA/, 'a bare postcode answer is retained only after Gaffer asks for a delivery postcode');
assert.match(promptedContact.context(), /Caller-provided callback phone: \+44 7000 222222/, 'a bare phone answer is retained only after Gaffer asks for a contact number');

const correctedContact = createCallMemory();
correctedContact.add('ai', 'What delivery postcode should I use?');
correctedContact.add('user', 'Does your pickup postcode end in EC1A 1BB? I am still checking my address.');
correctedContact.add('ai', 'What phone number should the team use to call you?');
correctedContact.add('user', 'Do not call +44 7000 222222. I will find the right number.');
correctedContact.add('user', 'Please do not call me on +44 7000 444444.');
assert.doesNotMatch(correctedContact.context(), /Caller-provided (?:delivery postcode|callback phone)|EC1A 1BB|7000 222222|7000 444444/, 'a pending contact question or a request not to call does not turn a quoted postcode or rejected phone into caller contact');
correctedContact.add('ai', 'What delivery postcode should I use?');
correctedContact.add('user', 'It’s SW1A 1AA, thanks.');
correctedContact.add('ai', 'What phone number should the team use to call you?');
correctedContact.add('user', 'It is +44 7000 333333.');
assert.match(correctedContact.context(), /Caller-provided delivery postcode: SW1A 1AA/, 'a single postcode with a conversational prefix remains usable');
assert.match(correctedContact.context(), /Caller-provided callback phone: \+44 7000 333333/, 'a single callback number with a conversational prefix remains usable');
correctedContact.add('user', 'Please call me on +44 7000 555555.');
assert.match(correctedContact.context(), /Caller-provided callback phone: \+44 7000 555555/, 'an explicit callback request remains usable');

const unpromptedContact = createCallMemory();
unpromptedContact.add('user', 'SW1A 1AA');
assert.doesNotMatch(unpromptedContact.context(), /Caller-provided delivery postcode|SW1A 1AA/, 'unprompted exact postcodes remain redacted');
const expiredPrompt = createCallMemory();
expiredPrompt.add('ai', 'What delivery postcode should I use?');
expiredPrompt.add('user', 'I do not know.');
expiredPrompt.add('user', 'SW1A 1AA');
assert.doesNotMatch(expiredPrompt.context(), /Caller-provided delivery postcode|SW1A 1AA/, 'a field request expires after the next caller turn');
memory.clear();
memory.add('user', 'My name is Alex.');
for (let index = 0; index < 100; index++) memory.add('tool', `Tool result ${index}: ${'x'.repeat(1000)}`);
memory.add('user', 'Please book the FX3.');
const bounded = memory.context();
assert.match(bounded, /My name is Alex/);
assert.match(bounded, /Please book the FX3/);
assert.match(bounded, /messages omitted/);
assert(bounded.length < 65_000, 'handover remains bounded for long calls');
for (const line of bounded.split('\n').filter(line => line.startsWith('{'))) assert.doesNotThrow(() => JSON.parse(line), 'retained records must remain whole');
memory.clear();
memory.add('user', '\u0000'.repeat(9000));
assert.match(memory.context(), /Message truncated/, 'large escaped messages remain a complete bounded record');
memory.clear();
assert.equal(memory.context(), '', 'ending a call clears all continuity state');
console.log('PASS voice public context and reconnect history redact gated pickup details.');
