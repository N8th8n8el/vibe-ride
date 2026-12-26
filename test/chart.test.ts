import test from 'node:test';
import assert from 'node:assert/strict';
import { smooth } from '../src/chart.ts';
import { profile } from '../src/picture.ts';
import { rideFile } from '../src/history.ts';

test('smoothing averages neighbours, keeps gaps and does not shift', () => {
  assert.deepEqual(smooth([0, 0, 30, 0, 0], 3), [0, 10, 10, 10, 0]);
  assert.deepEqual(smooth([10, null, 20], 3), [10, null, 20]);
  assert.deepEqual(smooth([5, undefined], 15), [5, null]);
  assert.deepEqual(smooth([], 5), []);
});
test('the altitude profile is even in distance, also with stops', () => {
  const at = (distance: number, altitude: number, i: number) => ({ t: i * 1000, power: 1, cadence: 1, distance, altitude });
  const ride = (points: number[][]) => rideFile('r', 200, points.map(([d, a], i) => at(d, a, i)));
  assert.deepEqual(profile(ride([[0, 100], [0, 100], [10, 110], [10, 110], [40, 140]]), 4), [100, 110, 120, 130, 140]);
  assert.deepEqual(profile(ride([[0, 100]]), 2), [100, 100, 100]);
});
