import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkout, totalDuration } from '../src/core.ts';
import { HOUR_WORKOUTS } from '../src/workouts.ts';

test('the included one-hour workouts last an hour', () => {
  for (const { name, text } of HOUR_WORKOUTS) assert.equal(totalDuration(parseWorkout(text)), 3600, name);
  assert.equal(new Set(HOUR_WORKOUTS.map(w => w.id)).size, HOUR_WORKOUTS.length);
});
