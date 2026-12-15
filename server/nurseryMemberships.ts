export type NurserySessionRole = 'nursery_admin' | 'nursery_manager' | 'nursery_staff';

export function getSessionRoleForMembership(role: string | null | undefined): NurserySessionRole | null {
  if (role === 'owner') return 'nursery_admin';
  if (role === 'manager') return 'nursery_manager';
  if (role === 'staff') return 'nursery_staff';
  return null;
}
