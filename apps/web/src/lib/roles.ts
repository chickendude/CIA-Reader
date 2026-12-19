export const userRoles = ['user', 'staff', 'curator', 'admin'] as const;
export type UserRole = (typeof userRoles)[number];

export function isLibraryStaff(role: UserRole | undefined | null) {
  return role === 'staff' || canModerate(role);
}

export function canModerate(role: UserRole | undefined | null) {
  return role === 'curator' || role === 'admin';
}
