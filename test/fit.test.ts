import test from 'node:test';
import assert from 'node:assert/strict';
import { exportFIT } from '../src/fit.ts';

const crc = (b: Uint8Array) => b.reduce((c, x) => { c ^= x; for (let i = 0; i < 8; i++) c = c & 1 ? c >> 1 ^ 0xa001 : c >> 1; return c; }, 0);

test('exports FIT', () => {
  const t0 = Date.UTC(2026, 0, 1);
  const ride = [0, 1000, 2000].map(t => ({ t: t0 + t, power: 200, cadence: 90 }));
  const file = exportFIT(ride), view = new DataView(file.buffer);
  assert.equal(String.fromCharCode(...file.subarray(8, 12)), '.FIT');
  assert.equal(view.getUint32(4, true), file.length - 16);
  assert.equal(crc(file.subarray(0, 14)), 0); // a CRC over data plus its own CRC is zero
  assert.equal(crc(file), 0);
  // One more record: header, time, power, cadence.
  assert.equal(exportFIT([...ride, { t: t0 + 3000, power: 0, cadence: null }]).length, file.length + 8);
  // A sample in the same clock second is dropped.
  assert.equal(exportFIT([...ride, { t: t0 + 2999, power: 0, cadence: null }]).length, file.length);
});
