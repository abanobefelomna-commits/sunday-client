import test from 'node:test';
import assert from 'node:assert/strict';
import { mapWithConcurrency } from '../../src/server/concurrency.ts';

test('mapWithConcurrency never exceeds the limit and processes every item', async () => {
  let active = 0;
  let peak = 0;
  const { results, skipped } = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
    return n * 2;
  });
  assert.equal(peak <= 3, true);
  assert.deepEqual(results.sort((a, b) => a - b), [2, 4, 6, 8, 10, 12, 14]);
  assert.deepEqual(skipped, []);
});

test('mapWithConcurrency skips items that were not started before the deadline', async () => {
  const { results, skipped } = await mapWithConcurrency(['a', 'b', 'c'], 1, async (item) => item, Date.now() - 1);
  assert.deepEqual(results, []);
  assert.deepEqual(skipped, ['a', 'b', 'c']);
});

test('mapWithConcurrency handles an empty list', async () => {
  const { results, skipped } = await mapWithConcurrency([], 4, async (x) => x);
  assert.deepEqual(results, []);
  assert.deepEqual(skipped, []);
});
