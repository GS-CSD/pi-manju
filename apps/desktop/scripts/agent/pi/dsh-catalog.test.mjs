import {test} from 'node:test';
import assert from 'node:assert/strict';
import {supportedDshCatalog} from './native-routing.mjs';

test('DSH catalog intersects account approvals with installed adapter support without synthesizing IDs', () => {
  const adapter = [{id: 'supported-a'}, {id: 'supported-b'}];
  assert.deepEqual(supportedDshCatalog(adapter, ['supported-a', 'future-account-id']), [adapter[0]]);
  assert.deepEqual(supportedDshCatalog(adapter, []), []);
  assert.deepEqual(supportedDshCatalog(adapter, undefined), []);
  assert.deepEqual(supportedDshCatalog(adapter, ['supported-b', 'supported-b']), [adapter[1]]);
});
