import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeProvider, safeUrl } from '../server.js';

test('normalizes a valid provider record', () => {
  const provider = normalizeProvider({
    name: 'Example Taxi',
    category: 'taxi',
    service_area: 'Jersey City, NJ',
    phone: '+1 201 555 0100',
    website: 'https://example.com'
  });
  assert.equal(provider.name, 'Example Taxi');
  assert.equal(provider.category, 'taxi');
  assert.equal(provider.verified, false);
});

test('rejects unsupported categories and missing service area', () => {
  assert.throws(() => normalizeProvider({ name: 'Test', category: 'unknown', service_area: 'NJ' }));
  assert.throws(() => normalizeProvider({ name: 'Test Taxi', category: 'taxi' }));
});

test('rejects unsafe URL protocols', () => {
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('https://example.com'), 'https://example.com/');
});