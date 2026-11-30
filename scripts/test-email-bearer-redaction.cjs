const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { redactAccountBearerLinks } = load('shared/redactAccountBearerLinks.ts');
const realSecret = 'aB3_'.repeat(10) + 'xyz';
const variants = [
  'https://dbcinemarentals.com/account/%61ccess#SECRET',
  'https://dbcinemarentals.com%2Faccount%2Faccess%23SECRET',
  'https://dbcinemarentals.com/account%252Faccess%253Ftoken%253DSECRET',
  'https:&#47;&#47;dbcinemarentals.com&#47;account&#47;setup&#63;token=SECRET',
  '/account/verification-claim?secret=SECRET',
  'https://dbcinemarentals.com/account/\naccess#SECRET',
  'https://dbcinemarentals.com/account/%0aaccess#SECRET',
  'https://dbcinemarentals.com/%252525252561ccount%25252525252faccess%252525252523SECRET',
  'https://dbcinemarentals.com/account/acc\ness#SECRET',
  'https://dbcinemarentals.com/account/access#\nMY_PRIVATE_SECRET',
  'https://dbcinemarentals.com/account/access#MY_PRIVATE_\nSECRET',
  `https://dbcinemarentals.com/account/acc\ness#${realSecret.slice(0, 15)}\n${realSecret.slice(15)}`,
  `https://dbcinemarentals.com/account/access#\n${realSecret}`,
];
for (const link of variants) {
  const result = redactAccountBearerLinks(`On Tuesday someone wrote:\n> ${link}\nhttps://dbcinemarentals.com/gear/sony-fx3`);
  assert.doesNotMatch(result, /SECRET/, link);
  assert(!result.includes(realSecret.slice(0, 15)) && !result.includes(realSecret.slice(15)), 'neither wrapped bearer fragment may persist');
  assert.match(result, /https:\/\/dbcinemarentals\.com\/gear\/sony-fx3/);
  assert.equal(redactAccountBearerLinks(result), result, 'redaction is idempotent');
}
for (const link of ['https://dbcinemarentals.com/gear/fx3?campaign=1&amp=2', 'https://dbcinemarentals.com/gear/fx3?x=1&numItems=2', 'https://dbcinemarentals.com/gear/fx3?x=1&quest=hello']) {
  assert.equal(redactAccountBearerLinks(link), link, 'ordinary query parameters must remain usable');
}
const prose = `Hello,\nhttps://dbcinemarentals.com/account/access#${realSecret}\nThanks for your help.\nhttps://dbcinemarentals.com/gear/sony-fx3`;
assert.match(redactAccountBearerLinks(prose), /Thanks for your help\.\nhttps:\/\/dbcinemarentals\.com\/gear\/sony-fx3/, 'a complete bearer link cannot swallow following prose or gear links');
console.log('PASS email bearer redaction: encoded paths, query, fragments, entities and quoted replies');
