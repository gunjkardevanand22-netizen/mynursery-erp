export type NurserySessionRole = 'nursery_admin' | 'nursery_manager' | 'nursery_staff';

export interface NurseryMembershipScope {
  userId: number | null;
  nurseryId: number | null;
  role: string | null;
  nurseryStatus: string | null;
}

export function getSessionRoleForMembership(role: string | null | undefined): NurserySessionRole | null {
  if (role === 'owner') return 'nursery_admin';
  if (role === 'manager') return 'nursery_manager';
  if (role === 'staff') return 'nursery_staff';
  return null;
}

export function getAuthorizedSessionRole(
  userId: number,
  nurseryId: number | null,
  membership: NurseryMembershipScope
): NurserySessionRole | null {
  if (
    !nurseryId ||
    membership.userId !== userId ||
    membership.nurseryId !== nurseryId ||
    membership.nurseryStatus !== 'active'
  ) {
    return null;
  }
  return getSessionRoleForMembership(membership.role);
}

export function hasNurseryManagementAccess(role: string | null | undefined): boolean {
  return role === 'nursery_admin' || role === 'nursery_manager';
}

export function hasSuperAdminAccess(role: string | null | undefined): boolean {
  return role === 'super_admin';
}
