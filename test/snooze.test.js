// How long a thread can be snoozed for.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { INDEFINITELY, snoozeChoices } = require('../out/snooze');

const at = (iso) => snoozeChoices(new Date(iso));
const byLabel = (choices) => Object.fromEntries(choices.map((c) => [c.label, c.until]));

test('hours are counted from now, and the last choice is to the end of time', () => {
  const choices = byLabel(at('2026-12-12T12:00:00Z'));
  assert.equal(choices['In 1 hour'], '2026-12-12T13:00:00.000Z');
  assert.equal(choices['In 3 hours'], '2026-12-12T15:00:00.000Z');
  assert.equal(choices.Indefinitely, INDEFINITELY);
  assert.equal(INDEFINITELY, '9999-12-31T23:59:59Z');
});

test('tomorrow and next Monday are nine in the morning, local time, and always ahead', () => {
  // A Saturday, and a Monday.
  for (const now of ['2026-12-12T12:00:00', '2026-12-14T08:00:00']) {
    const choices = byLabel(snoozeChoices(new Date(now)));
    const tomorrow = new Date(choices['Tomorrow morning']);
    const monday = new Date(choices['Next Monday morning']);
    assert.equal(tomorrow.getHours(), 9);
    assert.equal(tomorrow.getDate(), new Date(now).getDate() + 1);
    assert.equal(monday.getHours(), 9);
    assert.equal(monday.getDay(), 1);
    assert.ok(monday > new Date(now));
    // On a Monday it is the Monday after, not today.
    assert.ok(monday.getDate() !== new Date(now).getDate() || monday.getMonth() !== new Date(now).getMonth());
  }
});
