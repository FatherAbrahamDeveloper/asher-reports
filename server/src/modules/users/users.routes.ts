import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { companies, refreshTokens, users } from '../../db/schema.js';
import { authenticate, hashPassword, requirePermission } from '../../core/auth.js';
import { badRequest, conflict, notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BUSINESSES, isManagementRole, ROLES, STAFF_BUSINESS, type Business, type Role } from '../../core/permissions.js';

export const usersRouter = Router();
usersRouter.use(authenticate);

const publicColumns = {
  id: users.id, fullName: users.fullName, username: users.username, email: users.email, phone: users.phone,
  role: users.role, status: users.status, statusReason: users.statusReason, requestedBusiness: users.requestedBusiness,
  business: companies.code, photoFaceChecked: users.photoFaceChecked, hasPhoto: sql<boolean>`${users.photo} is not null`,
  approvedAt: users.approvedAt, lastLoginAt: users.lastLoginAt, createdAt: users.createdAt,
};

const listQuery = z.object({ status: z.enum(['PENDING', 'ACTIVE', 'REJECTED', 'DEACTIVATED']).optional() });

usersRouter.get('/', requirePermission('users.read'), async (req, res) => {
  const { status } = listQuery.parse(req.query);
  const rows = await db.select(publicColumns).from(users)
    .leftJoin(companies, eq(users.companyId, companies.id))
    .where(status ? eq(users.status, status) : undefined)
    .orderBy(desc(sql`${users.status} = 'PENDING'`), asc(users.fullName));
  ok(res, rows);
});

usersRouter.get('/:id/photo', requirePermission('users.read'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [row] = await db.select({ photo: users.photo, mime: users.photoMime }).from(users).where(eq(users.id, id));
  if (!row?.photo) throw notFound('No photo');
  res.setHeader('Content-Type', row.mime ?? 'image/jpeg');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(row.photo);
});

// ----- Everything below is Super Admin only -----
const assignSchema = z.object({
  role: z.enum(ROLES),
  business: z.enum(BUSINESSES).nullable().optional(),
});

async function resolveCompany(role: Role, business: Business | null | undefined) {
  if (isManagementRole(role)) return null; // management roles see every business
  const expected = STAFF_BUSINESS[role]!;
  if (business && business !== expected) throw badRequest(`${role} must belong to ${expected}`);
  const [c] = await db.select({ id: companies.id }).from(companies).where(eq(companies.code, expected));
  if (!c) throw badRequest('Business not set up');
  return c.id;
}

async function loadUser(id: string) {
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u) throw notFound('User not found');
  return u;
}

async function assertNotLastSuperAdmin(userId: string) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(users)
    .where(and(eq(users.role, 'SUPER_ADMIN'), eq(users.status, 'ACTIVE'), ne(users.id, userId)));
  if (n === 0) throw conflict('There must always be at least one active Super Admin');
}

usersRouter.post('/:id/approve', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { role, business } = assignSchema.parse(req.body);
  const u = await loadUser(id);
  if (u.status !== 'PENDING') throw conflict('Only pending accounts can be approved');
  const companyId = await resolveCompany(role, business);
  await db.update(users).set({
    status: 'ACTIVE', role, companyId, statusReason: null, approvedById: req.user!.id, approvedAt: new Date(),
  }).where(eq(users.id, id));
  await audit(req, { action: 'user.approved', entity: 'user', entityId: id, before: { status: u.status }, after: { status: 'ACTIVE', role, companyId } });
  ok(res, { approved: true });
});

const reasonSchema = z.object({ reason: z.string().trim().max(300).optional() });

usersRouter.post('/:id/reject', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = reasonSchema.parse(req.body ?? {});
  const u = await loadUser(id);
  if (u.status !== 'PENDING') throw conflict('Only pending accounts can be rejected');
  // A rejected request keeps no photo.
  await db.update(users).set({ status: 'REJECTED', statusReason: reason ?? null, photo: null, photoMime: null }).where(eq(users.id, id));
  await audit(req, { action: 'user.rejected', entity: 'user', entityId: id, after: { reason } });
  ok(res, { rejected: true });
});

usersRouter.patch('/:id/role', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { role, business } = assignSchema.parse(req.body);
  const u = await loadUser(id);
  if (u.status !== 'ACTIVE') throw conflict('Only active accounts can be changed');
  if (u.role === 'SUPER_ADMIN' && role !== 'SUPER_ADMIN') await assertNotLastSuperAdmin(id);
  const companyId = await resolveCompany(role, business);
  // Bump token version so the new role applies immediately.
  await db.update(users).set({ role, companyId, tokenVersion: u.tokenVersion + 1 }).where(eq(users.id, id));
  await audit(req, { action: 'user.role_changed', entity: 'user', entityId: id, before: { role: u.role, companyId: u.companyId }, after: { role, companyId } });
  ok(res, { updated: true });
});

usersRouter.post('/:id/deactivate', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = reasonSchema.parse(req.body ?? {});
  if (id === req.user!.id) throw conflict('You cannot deactivate your own account');
  const u = await loadUser(id);
  if (u.status !== 'ACTIVE') throw conflict('Account is not active');
  if (u.role === 'SUPER_ADMIN') await assertNotLastSuperAdmin(id);
  await db.update(users).set({ status: 'DEACTIVATED', statusReason: reason ?? null, tokenVersion: u.tokenVersion + 1 }).where(eq(users.id, id));
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, id), isNull(refreshTokens.revokedAt)));
  await audit(req, { action: 'user.deactivated', entity: 'user', entityId: id, after: { reason } });
  ok(res, { deactivated: true });
});

usersRouter.post('/:id/activate', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const u = await loadUser(id);
  if (u.status !== 'DEACTIVATED') throw conflict('Account is not deactivated');
  if (!u.role) throw conflict('Account has no role; approve it instead');
  await db.update(users).set({ status: 'ACTIVE', statusReason: null }).where(eq(users.id, id));
  await audit(req, { action: 'user.activated', entity: 'user', entityId: id });
  ok(res, { activated: true });
});

/** Super Admin resets a password; the staff member must change it at next sign-in. No email or SMS needed. */
usersRouter.post('/:id/reset-password', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const u = await loadUser(id);
  const temp = `Asher-${crypto.randomInt(1000, 9999)}-${crypto.randomBytes(2).toString('hex')}`;
  await db.update(users).set({
    passwordHash: await hashPassword(temp), mustChangePassword: true, failedLogins: 0, lockedUntil: null,
    tokenVersion: u.tokenVersion + 1,
  }).where(eq(users.id, id));
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, id), isNull(refreshTokens.revokedAt)));
  await audit(req, { action: 'user.password_reset', entity: 'user', entityId: id });
  ok(res, { temporaryPassword: temp });
});

/** Permanently removes the profile photo (e.g. on request). */
usersRouter.delete('/:id/photo', requirePermission('users.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await loadUser(id);
  await db.update(users).set({ photo: null, photoMime: null, photoFaceChecked: false }).where(eq(users.id, id));
  await audit(req, { action: 'user.photo_deleted', entity: 'user', entityId: id });
  ok(res, { deleted: true });
});
