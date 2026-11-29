const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { validateExchangeTime } = load('shared/exchangeTime.ts');
const day = value => Date.parse(`${value}T00:00:00Z`);
const rental = { start: day('2030-06-01'), end: day('2030-06-04'), pickupTime: '10:00', returnTime: '18:00' };
const now = Date.parse('2030-06-02T09:00:00Z');
assert.equal(validateExchangeTime({day: day('2030-06-02'), time: '12:00'}, rental, now), Date.parse('2030-06-02T11:00:00Z'));
for (const value of [
  {day: day('2030-06-02'), time: '10:00'},
  {day: day('2030-06-04'), time: '18:00'},
  {day: day('2030-05-31'), time: '12:00'},
  {day: day('2030-06-02') + 1, time: '12:00'},
  {day: day('2030-06-02'), time: '25:00'},
]) assert.throws(() => validateExchangeTime(value, rental, now));
assert.throws(() => validateExchangeTime({day: day('2030-06-02'), time: '12:00'}, {...rental, returnTime: undefined}, now), /rental times/);
const dstRental = {start: day('2030-03-30'), end: day('2030-04-01'), pickupTime: '10:00', returnTime: '18:00'};
assert.throws(() => validateExchangeTime({day: day('2030-03-31'), time: '01:30'}, dstRental, day('2030-03-30')), /ambiguous or does not exist/);
const autumnRental = {start: day('2030-10-26'), end: day('2030-10-28'), pickupTime: '10:00', returnTime: '18:00'};
assert.throws(() => validateExchangeTime({day: day('2030-10-27'), time: '01:30'}, autumnRental, day('2030-10-26')), /ambiguous or does not exist/);
console.log('PASS exchange time: London conversion, strict window, legacy clocks and DST gaps/overlaps');
