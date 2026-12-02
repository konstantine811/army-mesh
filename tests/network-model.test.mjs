import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/network-model.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { coordinates, idOf, labelOf } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
test('Map uses received integer coordinates and never invents absent positions', () => {
  assert.deepEqual(coordinates({ latitudeI: 500000000, longitudeI: 300000000 }), [50,30]);
  assert.deepEqual(coordinates({ latitudeI: 0, longitudeI: -10000000 }), [0,-1]);
  assert.equal(coordinates(), undefined); assert.equal(coordinates({ latitudeI: 500000000 }), undefined);
  assert.equal(coordinates({ latitudeI: 910000000, longitudeI: 0 }), undefined);
  assert.equal(coordinates({ latitudeI: NaN, longitudeI: 0 }), undefined);
});
test('Unknown nodes retain their real ID rather than a fabricated name', () => {
  assert.equal(idOf(0x43944dc), '!043944dc'); assert.equal(labelOf({num:0x43944dc}), '!043944dc');
  assert.equal(labelOf({ num: 1, user: { longName: 'Radio' } }), 'Radio');
});
