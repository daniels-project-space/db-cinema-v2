const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

const source = fs.readFileSync('shared/deliveryScope.ts', 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const scope = {};
new Function('exports', js)(scope);

for (const question of [
  'Will the courier rig the lights?',
  'Can your driver assemble the camera?',
  'Can you deliver and set up the equipment?',
  'Do you offer setup?',
  'Is equipment installation included?',
  'Can I have the gear set up at my venue?',
  'Do you provide equipment setup?',
  'Does DB Cinema set up the lights?',
  'Can delivery include camera setup?',
  'Can your driver mount the camera?',
  'Will you unbox the camera?',
  'Can you get the camera ready to shoot?',
  'Can you put the kit together?',
  'Can you set it up on delivery?',
  'Can you set the camera up at my venue?',
  'Can you set the lens up?',
  'Will your driver set the tripod up?',
  'Does delivery include setting up the lights?',
  'Can the courier put my camera together?',
  'Could you deliver and mount the camera?',
]) assert.equal(scope.asksWhetherDbCinemaSetsUpEquipment(question), true, question);

assert.equal(scope.enforceDeliveryScope('Yes.', 'Can you set the lens up?'), scope.DELIVERY_SCOPE_NOTE);
for (const question of ['Does delivery include setting up the lights?', 'Can the courier put my camera together?', 'Could you deliver and mount the camera?']) {
  for (const promise of ['Yes, setup is included.', 'We can install it for you.']) assert.equal(scope.enforceDeliveryScope(promise, question), scope.DELIVERY_SCOPE_NOTE, `${question}: ${promise}`);
}
for (const promise of ['Yes, our driver handles the setup.', 'Sure, we can set it all up for you.', 'Our crew will prepare the lighting and cameras on site.', 'The courier will put your equipment together.', 'Our driver sets up at your location.', 'The service includes installation.']) {
  assert.equal(scope.enforceDeliveryScope(promise, 'Do you set up the gear?'), scope.DELIVERY_SCOPE_NOTE, promise);
}

for (const question of [
  'How do I set up the camera?',
  'Can you recommend a camera setup?',
  'What is the delivery cost?',
  'Can you recommend a lighting rig?',
  'How do I mount the camera?',
  'Can you set my account up on delivery day?',
  'Can you set up my account?',
  'Can you set up my account on delivery day?',
  'Can you install my software?',
  'How do I set up the camera myself?',
  'Can you set up the payment for the camera rental?',
  'Can you install the camera app on my phone?',
]) assert.equal(scope.asksWhetherDbCinemaSetsUpEquipment(question), false, question);
assert.equal(scope.asksWhetherDbCinemaSetsUpEquipment('Can you set up my account and set up the lights?'), true, 'A separate physical service is not hidden by account context');
assert.equal(scope.asksWhetherDbCinemaSetsUpEquipment('Can you install the camera on site and set up my account?'), true, 'Physical setup before an account request is also detected');
assert.equal(scope.enforceDeliveryScope('Yes, we can install it for you.', 'Can you install the camera on site and set up my account?'), scope.DELIVERY_SCOPE_NOTE);
for (const question of ['Can you install the camera and set up my account?', 'Could the courier mount my lens and install the app?', 'Can you set the tripod up and set up my account?', 'Can you set up the lights and install the camera app?']) {
  assert.equal(scope.asksWhetherDbCinemaSetsUpEquipment(question), true, question);
  assert.equal(scope.enforceDeliveryScope('Yes, we can install it for you.', question), scope.DELIVERY_SCOPE_NOTE, question);
}

assert.match(scope.DELIVERY_SCOPE_NOTE, /transport only.*setup is not included/i);
for (const promise of [
  'We will set up the kit at your door.',
  'Delivery includes equipment setup.',
  'Our team can assemble the camera on arrival.',
  'The courier will install the lights.',
  'We can rig the lights, and you do not need to be there.',
  'We do not charge extra and will set everything up.',
  'The delivery fee includes on-site equipment setup.',
  'Our team will operate the camera.',
  'We will get the camera ready to shoot on arrival.',
  'The driver will put everything together for you.',
  'We can mount the camera for you.',
  'We will unbox and connect the camera for you.',
  'We will leave the camera ready to shoot at your door.',
  'Our courier will deliver the kit ready to use.',
  'Delivery includes having the gear ready to film.',
  'Delivery to SW1A 1AA, setup at your door, and collection on Friday.',
  'What’s included: Delivery to SW1A 1AA, setup at your door, and collection on Friday.',
]) assert.equal(scope.enforceDeliveryScope(promise), scope.DELIVERY_SCOPE_NOTE, promise);
assert.equal(scope.enforceDeliveryScope('We deliver the kit. Setup at your door is included.'), 'We deliver the kit. ' + scope.DELIVERY_SCOPE_NOTE);
for (const safe of [
  'We do not set up equipment at your location.',
  'Equipment setup is not included.',
  'Delivery and collection cover transport only.',
  'You can set up the camera after delivery.',
  'We can help you set up your account.',
  'We can help with payment setup.',
  'We can walk you through setup remotely.',
  'Delivery includes transport; you can set up the equipment at your door.',
]) assert.equal(scope.enforceDeliveryScope(safe), safe, safe);
for (const answer of ['Yes, setup is included.', 'We can set that up for you.', 'Setup is available on arrival.', 'Yes.', 'Sure!', 'Of course.', 'Yes, we can.', 'Absolutely!']) {
  assert.equal(scope.enforceDeliveryScope(answer, 'Can you set up the equipment on delivery?'), scope.DELIVERY_SCOPE_NOTE, answer);
}
assert.equal(scope.enforceDeliveryScope('Yes.', 'Can you deliver on Friday?'), 'Yes.', 'A bare yes is only corrected for a setup request');
assert.equal(scope.enforceDeliveryScope('Yes.', 'Can you help me set up my account?'), 'Yes.', 'Account setup is unrelated');
assert.equal(scope.enforceDeliveryScope('Setup is not included.', 'Can you set up the equipment?'), 'Setup is not included.');
assert.equal(scope.enforceDeliveryScope('We can help set up your account.', 'Can you help me set up my account?'), 'We can help set up your account.');
assert.equal(scope.enforceDeliveryScope('We will deliver on Tuesday. We will set up the kit at your door.'), 'We will deliver on Tuesday. ' + scope.DELIVERY_SCOPE_NOTE);
assert.doesNotMatch(scope.enforceDeliveryScope('We do not set up cameras, but we can install the lights.'), /we can install/i);
assert.doesNotMatch(scope.enforceDeliveryScope('We do not set up cameras, but can install the lights.'), /can install/i);
assert.match(scope.enforceDeliveryScope('We do not set up cameras, but can install the lights.'), /setup is not included/i);
assert.equal(scope.enforceDeliveryScope('We deliver the camera. We can set it up for you.'), 'We deliver the camera. ' + scope.DELIVERY_SCOPE_NOTE);
assert.equal(scope.enforceDeliveryScope('We can set it up for you.'), scope.DELIVERY_SCOPE_NOTE);
assert.equal(scope.enforceDeliveryScope('Your account is ready. We can help set it up for you.'), 'Your account is ready. We can help set it up for you.');
assert.equal(scope.enforceDeliveryScope('We can help you set up your payment card.'), 'We can help you set up your payment card.');
assert.equal(scope.enforceDeliveryScope('We deliver the camera. You can set it up yourself.'), 'We deliver the camera. You can set it up yourself.');
assert.match(scope.enforceDeliveryScope('We do not charge for delivery and we can set up the camera.'), /setup is not included/);
console.log('Delivery setup scope checks passed.');
