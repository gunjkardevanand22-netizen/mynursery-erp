import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getAuthorizedSessionRole,
  getSessionRoleForMembership,
  hasNurseryManagementAccess,
  hasSuperAdminAccess,
} from './nurseryMemberships.ts';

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

test('allows an owner membership to authorize each nursery assigned to that owner', () => {
  for (const nurseryId of [1, 2]) {
    assert.equal(getAuthorizedSessionRole(10, nurseryId, {
      userId: 10,
      nurseryId,
      role: 'owner',
      nurseryStatus: 'active',
    }), 'nursery_admin');
  }
});

test('limits each manager session to its matching active nursery membership', () => {
  const managerOneMembership = {
    userId: 20,
    nurseryId: 1,
    role: 'manager',
    nurseryStatus: 'active',
  };
  const managerTwoMembership = {
    userId: 30,
    nurseryId: 2,
    role: 'manager',
    nurseryStatus: 'active',
  };

  assert.equal(getAuthorizedSessionRole(20, 1, managerOneMembership), 'nursery_manager');
  assert.equal(getAuthorizedSessionRole(20, 2, managerOneMembership), null);
  assert.equal(getAuthorizedSessionRole(30, 2, managerTwoMembership), 'nursery_manager');
  assert.equal(getAuthorizedSessionRole(30, 1, managerTwoMembership), null);
  assert.equal(getAuthorizedSessionRole(20, 1, { ...managerOneMembership, nurseryStatus: 'inactive' }), null);
});

test('grants operational management to owners and managers, but not staff or global administrators', () => {
  assert.equal(hasNurseryManagementAccess('nursery_admin'), true);
  assert.equal(hasNurseryManagementAccess('nursery_manager'), true);
  assert.equal(hasNurseryManagementAccess('nursery_staff'), false);
  assert.equal(hasNurseryManagementAccess('super_admin'), false);
  assert.equal(hasSuperAdminAccess('nursery_admin'), false);
  assert.equal(hasSuperAdminAccess('nursery_manager'), false);
  assert.equal(hasSuperAdminAccess('super_admin'), true);
});
