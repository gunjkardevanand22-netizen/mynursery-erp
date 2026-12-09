import assert from 'node:assert/strict';
import test from 'node:test';
import { hasValidPasswordLength, MIN_PASSWORD_LENGTH } from './passwordPolicy.ts';

test('requires a 12-character password for newly set credentials', () => {
  assert.equal(hasValidPasswordLength('a'.repeat(MIN_PASSWORD_LENGTH - 1)), false);
  assert.equal(hasValidPasswordLength('a'.repeat(MIN_PASSWORD_LENGTH)), true);
  assert.equal(hasValidPasswordLength('a'.repeat(1025)), false);
  assert.equal(hasValidPasswordLength(undefined), false);
});
