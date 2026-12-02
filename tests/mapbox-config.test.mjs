import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
const { outputFiles } = await build({ entryPoints: ['src/mapbox-config.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { isPublicMapboxToken, mapboxTileUrl, loadMapboxConfig } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const token='pk.fixture.signature';
test('Only public Mapbox tokens can be sent to the map API', () => {
  assert.equal(isPublicMapboxToken(token),true);assert.equal(isPublicMapboxToken('sk.fixture.signature'),false);
  assert.equal(isPublicMapboxToken('pk.fixture.signature&other=value'),false);
  assert.throws(()=>mapboxTileUrl('sk.fixture.signature','dark-v11'));
  assert.equal(mapboxTileUrl(token,'dark-v11'),'https://api.mapbox.com/styles/v1/mapbox/dark-v11/tiles/256/{z}/{x}/{y}?access_token=pk.fixture.signature');
});
test('Style path is whitelisted; malformed local preferences cannot crash or load secret tokens', () => {
  assert.throws(()=>mapboxTileUrl(token,'../../other'));
  assert.deepEqual(loadMapboxConfig({getItem:()=>JSON.stringify({token,style:'streets-v12'})}),{token,style:'streets-v12'});
  assert.equal(loadMapboxConfig({getItem:()=>'{'}),undefined);
  assert.equal(loadMapboxConfig({getItem:()=>JSON.stringify({token:'sk.fixture.signature',style:'dark-v11'})}),undefined);
  assert.equal(loadMapboxConfig({getItem:()=>{throw new Error('blocked');}}),undefined);
});

test('Deployment public token works without local storage; local override wins and secret defaults are rejected', () => {
  assert.deepEqual(loadMapboxConfig({getItem:()=>null},token),{token,style:'dark-v11'});
  assert.deepEqual(loadMapboxConfig({getItem:()=>{throw new Error('blocked');}},token),{token,style:'dark-v11'});
  assert.equal(loadMapboxConfig({getItem:()=>null},'sk.fixture.signature'),undefined);
  assert.deepEqual(loadMapboxConfig({getItem:()=>JSON.stringify({token:'pk.local.signature',style:'streets-v12'})},token),{token:'pk.local.signature',style:'streets-v12'});
});
