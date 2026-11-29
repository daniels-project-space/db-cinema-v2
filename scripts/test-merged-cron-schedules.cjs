const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('./lib/rentalTestHarness.cjs');
const cronSource = fs.readFileSync(path.resolve(__dirname, '../convex/crons.ts'), 'utf8');
const identifiers = [...cronSource.matchAll(/\bcrons\.[A-Za-z_$][\w$]*\(\s*["']([^"']+)["']/g)].map(([, identifier]) => identifier);
assert.equal(new Set(identifiers).size, identifiers.length, 'Cron identifiers must be unique before Convex loads the schedule');
assert.equal(identifiers.filter(identifier => identifier === 'sync-business-gmail').length, 1, 'Business Gmail sync has one source registration');
const jobs = load('convex/crons.ts').default.crons;
const names = Object.values(jobs).map(job => job.name);
assert.equal(new Set(names).size, names.length, 'A handler must not be scheduled twice');
assert.equal(jobs['sync-business-gmail'].name, 'gmailSync.sync');
assert.deepEqual(jobs['sync-business-gmail'].schedule, { minutes: 1, type: 'interval' });
for (const [job, reference, interval] of [
  ['schedule-rental-chat-reminders', 'rentalChatReminders.backfill', { hours: 1, type: 'interval' }],
  ['recover-rental-chat-reminders', 'rentalChatReminders.recover', { minutes: 2, type: 'interval' }],
  ['purge-rental-chat-reminder-metadata', 'rentalChatReminders.purgeMetadata', { hours: 24, type: 'interval' }],
  ['admin-push-recovery', 'adminPushDelivery.retryDue', { minutes: 2, type: 'interval' }],
  ['rental-email-provider-status', 'rentalEmailDelivery.checkProviderDue', { minutes: 5, type: 'interval' }],
]) {
  assert.equal(jobs[job]?.name, reference);
  assert.deepEqual(jobs[job].schedule, interval);
  const [file, handler] = reference.split('.');
  assert.equal(typeof load(`convex/${file}.ts`)[handler]?.handler, 'function', `${reference} must be registered`);
}
console.log('PASS merged schedules: unique handlers, reminder recovery, admin push and provider checks.');
