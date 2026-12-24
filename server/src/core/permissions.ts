export const ROLES = ['SUPER_ADMIN', 'MANAGEMENT', 'STORE_STAFF', 'HOTEL_STAFF', 'RENAMY_STAFF'] as const;
export type Role = (typeof ROLES)[number];
export const BUSINESSES = ['STORE', 'HOTEL', 'RENAMY'] as const;
export type Business = (typeof BUSINESSES)[number];

export const PERMISSIONS = [
  'store.read', 'store.submit',
  'hotel.read', 'hotel.write',
  'renamy.read', 'renamy.write',
  'corrections.request', 'corrections.decide',
  // Change other people's records after the fact: old dates, locked reports, bookings, attendance.
  'records.override', 'rota.manage',
  'imprest.read', 'imprest.write',
  'analytics.read', 'reports.export',
  'users.read', 'users.manage',
  'settings.manage', 'audit.read', 'notes.use',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  SUPER_ADMIN: PERMISSIONS,
  // Management oversees: sees all three businesses, analytics and exports, but does not do staff work.
  MANAGEMENT: [
    'store.read', 'hotel.read', 'renamy.read', 'corrections.decide', 'rota.manage',
    'imprest.read', 'imprest.write', 'analytics.read', 'reports.export', 'users.read', 'notes.use',
  ],
  STORE_STAFF: ['store.read', 'store.submit', 'corrections.request'],
  HOTEL_STAFF: ['hotel.read', 'hotel.write', 'corrections.request'],
  RENAMY_STAFF: ['renamy.read', 'renamy.write'],
};

export const permissionsFor = (role: Role | null | undefined): Permission[] =>
  role ? [...ROLE_PERMISSIONS[role]] : [];

export const hasPermission = (role: Role | null | undefined, p: Permission) =>
  !!role && ROLE_PERMISSIONS[role].includes(p);

/** Staff roles are tied to exactly one business. */
export const STAFF_BUSINESS: Partial<Record<Role, Business>> = { STORE_STAFF: 'STORE', HOTEL_STAFF: 'HOTEL', RENAMY_STAFF: 'RENAMY' };
export const isManagementRole = (role: Role | null | undefined) => role === 'SUPER_ADMIN' || role === 'MANAGEMENT';
