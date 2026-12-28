import test from 'node:test';
import assert from 'node:assert/strict';
import { linePath, smooth, ticks } from '../src/chart.ts';
import { profile } from '../src/picture.ts';
import { rideFile } from '../src/history.ts';

test('smoothing averages neighbours, keeps gaps and does not shift', () => {
  assert.deepEqual(smooth([0, 0, 30, 0, 0], 3), [0, 10, 10, 10, 0]);
  assert.deepEqual(smooth([10, null, 20], 3), [10, null, 20]);
  assert.deepEqual(smooth([5, undefined], 15), [5, null]);
  assert.deepEqual(smooth([], 5), []);
});
test('a live line scales to the readings and keeps gaps', () => {
  const { d, low, high } = linePath([[0, 100], [1, 140], [2, null], [3, 120]])!;
  assert.deepEqual([d, low, high], ['M0.0,95.0L1.0,5.0M3.0,50.0', 100, 140]);
  assert.equal(linePath([[0, 100], [1, 102]])?.high, 120);
  assert.equal(linePath([[0, null]]), null);
  assert.equal(linePath([[0, 100], [1, 200]], true)?.d, 'M0.0,50.0L1.0,5.0');
  assert.equal(linePath([]), null);
});
test('graph lines sit at a few round values', () => {
  assert.deepEqual(ticks(0, 209), [0, 100, 200]);
  assert.deepEqual(ticks(80, 127), [80, 100, 120]);
  assert.deepEqual(ticks(101, 199), [125, 150, 175]);
  assert.deepEqual(ticks(1525, 2239.4), [1750, 2000]);
  for (let low = 40; low < 200; low++) for (let span = 20; span < 160; span++) assert.ok(ticks(low, low + span).length >= 1);
});
test('the altitude profile is even in distance, also with stops', () => {
  const at = (distance: number, altitude: number, i: number) => ({ t: i * 1000, power: 1, cadence: 1, distance, altitude });
  const ride = (points: number[][]) => rideFile('r', 200, points.map(([d, a], i) => at(d, a, i)));
  assert.deepEqual(profile(ride([[0, 100], [0, 100], [10, 110], [10, 110], [40, 140]]), 4), [100, 110, 120, 130, 140]);
  assert.deepEqual(profile(ride([[0, 100]]), 2), [100, 100, 100]);
});
