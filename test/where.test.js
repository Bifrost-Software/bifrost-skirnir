const { test } = require('node:test');
const assert = require('node:assert/strict');
const { branchesFrom, strategyFor, worktreeChoice } = require('../out/where');

const refs = (list, isRepo = true) => ({ isRepo, refs: list });

test('local branches are listed with the checked-out one first', () => {
  const found = branchesFrom(
    refs([
      { name: 'feature', isRemote: false, current: false },
      { name: 'origin/main', isRemote: true, current: false },
      { name: 'main', isRemote: false, current: true },
    ])
  );
  assert.deepEqual(found, { current: 'main', names: ['main', 'feature'] });
});

test('a folder that is no repository, or an odd answer, has no branches', () => {
  assert.equal(branchesFrom(refs([], false)), undefined);
  assert.equal(branchesFrom(refs([])), undefined);
  assert.equal(branchesFrom(null), undefined);
  assert.equal(branchesFrom({ isRepo: true }), undefined);
});

test('not too many branches are offered', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ name: `b${i}`, isRemote: false }));
  assert.equal(branchesFrom(refs(many)).names.length, 50);
});

test('the choice becomes what T3 is told, and only for a branch that was listed', () => {
  const names = ['main', 'feature'];
  assert.deepEqual(strategyFor(worktreeChoice('feature'), names), { type: 'worktree', baseRef: 'feature' });
  assert.deepEqual(strategyFor('folder', names), { type: 'root' });
  assert.deepEqual(strategyFor(undefined, names), { type: 'root' });
  assert.deepEqual(strategyFor(worktreeChoice('--evil'), names), { type: 'root' });
});
