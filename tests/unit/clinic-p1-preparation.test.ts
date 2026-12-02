import test from 'node:test';
import assert from 'node:assert/strict';
import { collisionPeers, pilotSlugs } from '../../scripts/clinics/prepare-p1.ts';
test('P1 sample is fixed and collision peers cover entire catalog without exposing keys',()=>{
  assert.equal(new Set(pilotSlugs).size,6);
  const all=[{slug:'a',keys:['same','unique']},{slug:'b',keys:['same']},{slug:'outside-pilot',keys:['unique']},{slug:'c',keys:[]}];
  assert.deepEqual(collisionPeers('a',all),['b','outside-pilot']);
  assert.deepEqual(collisionPeers('c',all),[]);
  assert.deepEqual(collisionPeers('missing',all),[]);
});
