import assert from 'node:assert/strict';
import test from 'node:test';
import { getSessionRoleForMembership } from './nurseryMemberships.ts';

test('maps each valid nursery membership to its existing application permission level', () => {
  assert.equal(getSessionRoleForMembership('owner'), 'nursery_admin');
  assert.equal(getSessionRoleForMembership('manager'), 'nursery_manager');
  assert.equal(getSessionRoleForMembership('staff'), 'nursery_staff');
});

test('rejects unknown or missing nursery membership roles', () => {
  assert.equal(getSessionRoleForMembership('super_admin'), null);
  assert.equal(getSessionRoleForMembership(''), null);
  assert.equal(getSessionRoleForMembership(null), null);
});
