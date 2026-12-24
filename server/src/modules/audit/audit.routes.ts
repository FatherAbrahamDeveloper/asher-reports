import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq, gte, like, lt, notInArray, or, type SQL } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { auditLogs, users } from '../../db/schema.js';
import { authenticate, requirePermission } from '../../core/auth.js';
import { ok } from '../../core/http.js';
import { addDays } from '../../core/time.js';

// Activity log for the Super Admin: who did what, when, with the values before and after.
export const auditRouter = Router();
auditRouter.use(authenticate, requirePermission('audit.read'));

/** Routine events that would bury the real changes. Shown only when asked for. */
const ROUTINE = ['auth.login', 'auth.logout', 'renamy.clock_in', 'renamy.clock_out', 'renamy.report_saved', 'export.downloaded'];
const AREAS = ['store', 'hotel', 'renamy', 'imprest', 'user', 'auth', 'rota', 'export'] as const;
/** Actions worth a second look: money removed, records changed after the fact, access changed. */
export const SENSITIVE = new Set([
  'store.report_corrected', 'store.report_deleted', 'hotel.booking_cancelled', 'hotel.booking_changed', 'hotel.rate_changed',
  'imprest.entry_cancelled', 'imprest.counter_set', 'renamy.attendance_adjusted', 'renamy.clock_code_replaced',
  'user.role_changed', 'user.deactivated', 'user.password_reset', 'auth.refresh_reuse', 'auth.login_failed',
]);

const query = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  actorId: z.string().uuid().optional(),
  area: z.enum(AREAS).optional(),
  sensitive: z.enum(['1']).optional(),
  routine: z.enum(['1']).optional(),
  before: z.coerce.number().int().positive().optional(),
});

auditRouter.get('/', async (req, res) => {
  const q = query.parse(req.query);
  const where: (SQL | undefined)[] = [];
  // Dates are Lagos days; Lagos is UTC+1 all year.
  if (q.from) where.push(gte(auditLogs.createdAt, new Date(`${q.from}T00:00:00+01:00`)));
  if (q.to) where.push(lt(auditLogs.createdAt, new Date(`${addDays(q.to, 1)}T00:00:00+01:00`)));
  if (q.actorId) where.push(eq(auditLogs.actorId, q.actorId));
  if (q.area) where.push(like(auditLogs.action, `${q.area}.%`));
  if (q.sensitive) where.push(or(...[...SENSITIVE].map((a) => eq(auditLogs.action, a))));
  else if (!q.routine) where.push(notInArray(auditLogs.action, ROUTINE));
  if (q.before) where.push(lt(auditLogs.id, q.before));

  const limit = 50;
  const rows = await db
    .select({
      id: auditLogs.id, action: auditLogs.action, entity: auditLogs.entity, entityId: auditLogs.entityId,
      before: auditLogs.before, after: auditLogs.after, ip: auditLogs.ip, createdAt: auditLogs.createdAt,
      actorId: auditLogs.actorId, actorName: users.fullName, actorRole: users.role,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(and(...where))
    .orderBy(desc(auditLogs.id))
    .limit(limit + 1);

  const more = rows.length > limit;
  const page = rows.slice(0, limit).map((r) => ({ ...r, sensitive: SENSITIVE.has(r.action) }));
  ok(res, { rows: page, next: more ? page[page.length - 1].id : null });
});

/** People who appear in the log, for the "who" filter. */
auditRouter.get('/people', async (_req, res) => {
  const people = await db.selectDistinct({ id: users.id, fullName: users.fullName, role: users.role })
    .from(auditLogs).innerJoin(users, eq(users.id, auditLogs.actorId)).orderBy(users.fullName);
  ok(res, people);
});
