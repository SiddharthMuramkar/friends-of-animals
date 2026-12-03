import { isStaffRole, type Grant } from "../../../access/domain/roles";

export function isGlobalSuperAdmin(grants: readonly Grant[]): boolean {
  return grants.some(
    ({ role, scope }) => role === "super_admin" && scope.type === "global"
  );
}

/** Staff recovery always acts on a different User with a Staff grant. */
export function canResetOtherStaff(
  initiatorId: string,
  targetId: string,
  targetGrants: readonly Grant[]
): boolean {
  return (
    initiatorId.toLowerCase() !== targetId.toLowerCase() &&
    targetGrants.some(({ role }) => isStaffRole(role))
  );
}
