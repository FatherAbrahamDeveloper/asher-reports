import { Router } from 'express';
import { z } from 'zod';
import { and, asc, between, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { companies, rotaEntries, users } from '../../db/schema.js';
import { authenticate, canAccessBusiness, requirePermission } from '../../core/auth.js';
import { badRequest, notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { BUSINESSES, hasPermission, isManagementRole, type Business, type Role } from '../../core/permissions.js';
import { lagosDate } from '../../core/time.js';

// Duty calendar: which days each staff member works, per month.
export const rotaRouter = Router();
rotaRouter.use(authenticate);

const STAFF_ROLE: Record<Business, Role> = { STORE: 'STORE_STAFF', HOTEL: 'HOTEL_STAFF', RENAMY: 'RENAMY_STAFF' };
const month = z.string().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM');
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function monthDays(m: string) {
  const [y, mo] = m.split('-').map(Number);
  const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
}
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 = Sunday

async function companyFor(code: Business) {
  const [c] = await db.select({ id: companies.id }).from(companies).where(eq(companies.code, code));
  if (!c) throw notFound('Business not set up');
  return c.id;
}
async function staffOf(code: Business) {
  return db.select({ id: users.id, fullName: users.fullName }).from(users)
    .where(and(eq(users.role, STAFF_ROLE[code]), eq(users.status, 'ACTIVE'))).orderBy(asc(users.fullName));
}

rotaRouter.get('/', async (req, res) => {
  const q = z.object({ business: z.enum(BUSINESSES), month: month.optional() }).parse(req.query);
  const u = req.user!;
  if (!canAccessBusiness(u, q.business)) throw notFound('Route not found');
  const m = q.month ?? lagosDate().slice(0, 7);
  const days = monthDays(m);
  // Renamy staff only see their own days; store and hotel staff see who is on duty.
  const onlySelf = u.role === 'RENAMY_STAFF';
  const staff = onlySelf ? [{ id: u.id, fullName: u.fullName }] : await staffOf(q.business);
  const entries = await db.select({ userId: rotaEntries.userId, date: rotaEntries.dutyDate, shift: rotaEntries.shift }).from(rotaEntries)
    .where(and(eq(rotaEntries.companyId, await companyFor(q.business)), between(rotaEntries.dutyDate, days[0], days[days.length - 1]),
      onlySelf ? eq(rotaEntries.userId, u.id) : undefined));
  ok(res, { business: q.business, month: m, days, staff, entries, canEdit: hasPermission(u.role, 'rota.manage') });
});

async function checkStaff(business: Business, userId: string) {
  const [s] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.role, STAFF_ROLE[business]), eq(users.status, 'ACTIVE')));
  if (!s) throw badRequest('That person is not active staff of this business');
}

const setBody = z.object({
  business: z.enum(BUSINESSES), userId: z.string().uuid(), date: isoDate,
  shift: z.enum(['FULL', 'MORNING', 'AFTERNOON']).nullable(),
});
rotaRouter.post('/set', requirePermission('rota.manage'), async (req, res) => {
  const { business, userId, date, shift } = setBody.parse(req.body);
  await checkStaff(business, userId);
  if (shift && shift !== 'FULL' && !(business === 'STORE' && weekday(date) === 0)) {
    throw badRequest('Morning and afternoon shifts are only for store Sundays');
  }
  const companyId = await companyFor(business);
  await db.delete(rotaEntries).where(and(eq(rotaEntries.userId, userId), eq(rotaEntries.dutyDate, date)));
  if (shift) await db.insert(rotaEntries).values({ companyId, userId, dutyDate: date, shift, createdById: req.user!.id });
  await audit(req, { action: 'rota.set', entity: 'rota', entityId: userId, after: { business, date, shift } });
  ok(res, { saved: true });
});

const patternBody = z.object({
  business: z.enum(BUSINESSES), userId: z.string().uuid(), month,
  weekdays: z.array(z.number().int().min(0).max(6)).max(7),
});
/** Replace a person's month with a weekly pattern, e.g. Mon, Wed, Fri. Single days can be adjusted afterwards. */
rotaRouter.post('/pattern', requirePermission('rota.manage'), async (req, res) => {
  const { business, userId, month: m, weekdays } = patternBody.parse(req.body);
  await checkStaff(business, userId);
  const companyId = await companyFor(business);
  const days = monthDays(m);
  const chosen = days.filter((d) => weekdays.includes(weekday(d)));
  await db.transaction(async (tx) => {
    await tx.delete(rotaEntries).where(and(eq(rotaEntries.userId, userId), inArray(rotaEntries.dutyDate, days)));
    if (chosen.length) await tx.insert(rotaEntries).values(chosen.map((d) => ({ companyId, userId, dutyDate: d, shift: 'FULL', createdById: req.user!.id })));
    await audit(req, { action: 'rota.pattern', entity: 'rota', entityId: userId, after: { business, month: m, weekdays } }, tx);
  });
  ok(res, { saved: chosen.length });
});
