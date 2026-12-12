// What the chat's pickers offer and start on, including Plan and Build.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { modelsFrom } = require('../out/live');
const { newThreadChoices, threadChoices } = require('../out/choices');

const provider = (instanceId, showInteractionModeToggle) => ({
  instanceId,
  displayName: instanceId,
  showInteractionModeToggle,
  models: [{ slug: `${instanceId}-m`, name: 'M', capabilities: { optionDescriptors: [] } }],
});
const models = modelsFrom({ providers: [provider('plans', true), provider('builds', false), provider('silent')] });

test('only an agent that says it has a Plan mode is offered one', () => {
  assert.deepEqual(models.map((m) => [m.instanceId, m.canPlan]), [['plans', true], ['builds', false], ['silent', false]]);
  const picker = newThreadChoices(models, undefined, undefined, undefined);
  assert.deepEqual(picker.models.map((m) => m.canPlan), [true, false, false]);
});

test('a new thread starts in Build, or in the mode last used', () => {
  assert.equal(newThreadChoices(models, undefined, undefined, undefined).chosenMode, 'default');
  const last = { instanceId: 'plans', model: 'plans-m', access: 'auto', mode: 'plan' };
  assert.equal(newThreadChoices(models, last, undefined, undefined).chosenMode, 'plan');
  assert.deepEqual(newThreadChoices(models, last, undefined, undefined).modes.map((m) => m.label), ['Build', 'Plan']);
});

test('an open thread shows the mode it has; anything but plan is Build', () => {
  const thread = (interactionMode) => ({ id: 't', modelSelection: { instanceId: 'plans', model: 'plans-m' }, interactionMode, activeRunId: null });
  assert.equal(threadChoices(thread('plan'), models, false).chosenMode, 'plan');
  assert.equal(threadChoices(thread('default'), models, false).chosenMode, 'default');
  assert.equal(threadChoices(thread(undefined), models, false).chosenMode, 'default');
});

test('a model T3 no longer offers is listed without a Plan mode', () => {
  const thread = { id: 't', modelSelection: { instanceId: 'gone', model: 'old' }, activeRunId: null };
  const gone = threadChoices(thread, models, false).models.find((m) => m.label === 'old');
  assert.equal(gone.canPlan, false);
});
