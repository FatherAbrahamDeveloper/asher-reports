import { Router, type RequestHandler } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { and, asc, between, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { attendance, settings, users, workReports, workTasks } from '../../db/schema.js';
import { authenticate, requireBusiness, requirePermission } from '../../core/auth.js';
import { AppError, badRequest, forbidden, notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { isManagementRole } from '../../core/permissions.js';
import { lagosDate, TZ } from '../../core/time.js';
import { monthDays } from '../rota/rota.routes.js';

export const renamyRouter = Router();
renamyRouter.use(authenticate, requireBusiness('RENAMY'));

export const RESUME_MINUTES = 9 * 60; // 9:00am; 9:01 is late
export const CLOSE_MINUTES = 17 * 60; // 5:00pm
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monthQ = z.string().regex(/^\d{4}-\d{2}$/);

/** Minutes past midnight in Lagos, counting whole minutes only (9:00:59 is still 9:00). */
export function lagosMinutes(at: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const h = Number(parts.find((p) => p.type === 'hour')!.value);
  const m = Number(parts.find((p) => p.type === 'minute')!.value);
  return h * 60 + m;
}
const flags = (a: { clockInAt: Date; clockOutAt: Date | null }) => ({
  late: lagosMinutes(a.clockInAt) > RESUME_MINUTES,
  lateMinutes: Math.max(0, lagosMinutes(a.clockInAt) - RESUME_MINUTES),
  leftEarly: !!a.clockOutAt && lagosMinutes(a.clockOutAt) < CLOSE_MINUTES,
});

const onlyManagement: RequestHandler = (req, _res, next) => (isManagementRole(req.user!.role) ? next() : next(forbidden()));
const onlyRenamyStaff: RequestHandler = (req, _res, next) =>
  req.user!.role === 'RENAMY_STAFF' ? next() : next(forbidden('Only Renamy staff have their own work reports and clock-in.'));

// ---------- Work reports ----------
async function reportWithTasks(userId: string, date: string) {
  const [r] = await db.select().from(workReports).where(and(eq(workReports.userId, userId), eq(workReports.workDate, date)));
  if (!r) return null;
  const tasks = await db.select({ id: workTasks.id, title: workTasks.title, status: workTasks.status, note: workTasks.note })
    .from(workTasks).where(eq(workTasks.reportId, r.id)).orderBy(asc(workTasks.sortOrder));
  return { id: r.id, workDate: r.workDate, summary: r.summary, submittedAt: r.submittedAt, updatedAt: r.updatedAt, tasks };
}

async function missedClockOuts(userId: string) {
  return db.select({ id: attendance.id, workDate: attendance.workDate }).from(attendance)
    .where(and(eq(attendance.userId, userId), isNull(attendance.clockOutAt), lt(attendance.workDate, lagosDate()), isNull(attendance.missedNoticeSeenAt)))
    .orderBy(desc(attendance.workDate));
}

renamyRouter.get('/me/today', onlyRenamyStaff, async (req, res) => {
  const today = lagosDate();
  const [att] = await db.select().from(attendance).where(and(eq(attendance.userId, req.user!.id), eq(attendance.workDate, today)));
  ok(res, {
    date: today,
    report: await reportWithTasks(req.user!.id, today),
    attendance: att ? { clockInAt: att.clockInAt, clockOutAt: att.clockOutAt, ...flags(att) } : null,
    missedClockOuts: await missedClockOuts(req.user!.id),
  });
});

renamyRouter.post('/me/missed/seen', onlyRenamyStaff, async (req, res) => {
  await db.update(attendance).set({ missedNoticeSeenAt: new Date() })
    .where(and(eq(attendance.userId, req.user!.id), isNull(attendance.clockOutAt), lt(attendance.workDate, lagosDate()), isNull(attendance.missedNoticeSeenAt)));
  ok(res, { seen: true });
});

const reportBody = z.object({
  summary: z.string().trim().min(3, 'Write a short summary of your day').max(5000),
  tasks: z.array(z.object({
    title: z.string().trim().min(1, 'Task cannot be empty').max(300),
    status: z.enum(['DONE', 'IN_PROGRESS', 'NOT_STARTED']),
    note: z.string().trim().max(1000).nullable().optional(),
  })).max(50),
});

/** Today's report only. It can be updated until midnight; after that it is locked. */
renamyRouter.put('/me/reports/:date', onlyRenamyStaff, async (req, res) => {
  const date = isoDate.parse(req.params.date);
  if (date !== lagosDate()) throw forbidden('You can only write or change today\'s report.');
  const input = reportBody.parse(req.body);
  const userId = req.user!.id;
  await db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: workReports.id }).from(workReports).where(and(eq(workReports.userId, userId), eq(workReports.workDate, date)));
    let id = existing?.id;
    if (id) {
      await tx.update(workReports).set({ summary: input.summary }).where(eq(workReports.id, id));
      await tx.delete(workTasks).where(eq(workTasks.reportId, id));
    } else {
      [{ id }] = await tx.insert(workReports).values({ userId, workDate: date, summary: input.summary }).returning({ id: workReports.id });
    }
    if (input.tasks.length) {
      await tx.insert(workTasks).values(input.tasks.map((t, i) => ({ reportId: id!, title: t.title, status: t.status, note: t.note || null, sortOrder: i })));
    }
  });
  await audit(req, { action: 'renamy.report_saved', entity: 'work_report', entityId: date });
  ok(res, await reportWithTasks(userId, date));
});

renamyRouter.get('/me/reports', onlyRenamyStaff, async (req, res) => {
  const m = monthQ.parse(req.query.month ?? lagosDate().slice(0, 7));
  const days = monthDays(m);
  const rows = await db.select({ workDate: workReports.workDate }).from(workReports)
    .where(and(eq(workReports.userId, req.user!.id), between(workReports.workDate, days[0], days[days.length - 1]))).orderBy(desc(workReports.workDate));
  ok(res, { month: m, reports: await Promise.all(rows.map((r) => reportWithTasks(req.user!.id, r.workDate))) });
});

// ---------- Clock in / out with the printed QR code ----------
const CLOCK_KEY = 'renamy.clockCode';
async function clockCode(): Promise<string> {
  const [s] = await db.select().from(settings).where(eq(settings.key, CLOCK_KEY));
  if (s) return (s.value as { code: string }).code;
  const code = crypto.randomBytes(18).toString('base64url');
  await db.insert(settings).values({ key: CLOCK_KEY, value: { code, createdAt: new Date().toISOString() } }).onConflictDoNothing();
  return clockCode();
}
const sameCode = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

renamyRouter.post('/clock', onlyRenamyStaff, async (req, res) => {
  const { code, confirmOut } = z.object({ code: z.string().min(10).max(200), confirmOut: z.boolean().optional() }).parse(req.body);
  if (!sameCode(code, await clockCode())) throw new AppError(400, 'INVALID_CODE', 'This is not the current office QR code. Ask management for the new one.');
  const userId = req.user!.id;
  const today = lagosDate();
  const now = new Date();
  const [att] = await db.select().from(attendance).where(and(eq(attendance.userId, userId), eq(attendance.workDate, today)));

  if (!att) {
    await db.insert(attendance).values({ userId, workDate: today, clockInAt: now });
    const f = flags({ clockInAt: now, clockOutAt: null });
    await audit(req, { action: 'renamy.clock_in', entity: 'attendance', entityId: today, after: f });
    return ok(res, { action: 'CLOCKED_IN', at: now, ...f });
  }
  if (att.clockOutAt) throw new AppError(409, 'ALREADY_OUT', 'You have already clocked out today.');
  if (!(await reportWithTasks(userId, today))) {
    throw new AppError(409, 'REPORT_REQUIRED', 'Submit today\'s work report before you clock out.');
  }
  if (!confirmOut) return ok(res, { action: 'CONFIRM_OUT', earlyIfNow: lagosMinutes(now) < CLOSE_MINUTES });
  await db.update(attendance).set({ clockOutAt: now }).where(eq(attendance.id, att.id));
  const f = flags({ clockInAt: att.clockInAt, clockOutAt: now });
  await audit(req, { action: 'renamy.clock_out', entity: 'attendance', entityId: today, after: f });
  ok(res, { action: 'CLOCKED_OUT', at: now, ...f });
});

// ---------- Management ----------
renamyRouter.get('/clock-code', onlyManagement, async (_req, res) => ok(res, { code: await clockCode() }));

renamyRouter.post('/clock-code/regenerate', onlyManagement, async (req, res) => {
  if (req.user!.role !== 'SUPER_ADMIN') throw forbidden('Only the Super Admin can replace the office QR code.');
  const code = crypto.randomBytes(18).toString('base64url');
  await db.insert(settings).values({ key: CLOCK_KEY, value: { code, createdAt: new Date().toISOString() } })
    .onConflictDoUpdate({ target: settings.key, set: { value: { code, createdAt: new Date().toISOString() }, updatedAt: new Date() } });
  await audit(req, { action: 'renamy.clock_code_replaced', entity: 'setting', entityId: CLOCK_KEY });
  ok(res, { code });
});

renamyRouter.get('/staff', onlyManagement, async (_req, res) => {
  ok(res, await db.select({ id: users.id, fullName: users.fullName }).from(users)
    .where(and(eq(users.role, 'RENAMY_STAFF'), eq(users.status, 'ACTIVE'))).orderBy(asc(users.fullName)));
});

renamyRouter.get('/staff-reports', onlyManagement, async (req, res) => {
  const q = z.object({ date: isoDate.optional(), userId: z.string().uuid().optional() }).parse(req.query);
  const date = q.date ?? lagosDate();
  const rows = await db.select({ userId: workReports.userId, fullName: users.fullName }).from(workReports)
    .innerJoin(users, eq(users.id, workReports.userId))
    .where(and(eq(workReports.workDate, date), q.userId ? eq(workReports.userId, q.userId) : undefined)).orderBy(asc(users.fullName));
  ok(res, { date, reports: await Promise.all(rows.map(async (r) => ({ ...r, report: await reportWithTasks(r.userId, date) }))) });
});

renamyRouter.get('/attendance', onlyManagement, async (req, res) => {
  const m = monthQ.parse(req.query.month ?? lagosDate().slice(0, 7));
  const days = monthDays(m);
  const rows = await db.select({
    id: attendance.id, userId: attendance.userId, fullName: users.fullName, workDate: attendance.workDate,
    clockInAt: attendance.clockInAt, clockOutAt: attendance.clockOutAt, adjustmentNote: attendance.adjustmentNote,
  }).from(attendance).innerJoin(users, eq(users.id, attendance.userId))
    .where(between(attendance.workDate, days[0], days[days.length - 1])).orderBy(desc(attendance.workDate), asc(users.fullName));
  const today = lagosDate();
  const reported = rows.length
    ? await db.select({ userId: workReports.userId, workDate: workReports.workDate }).from(workReports)
      .where(and(inArray(workReports.userId, [...new Set(rows.map((r) => r.userId))]), between(workReports.workDate, days[0], days[days.length - 1])))
    : [];
  const hasReport = new Set(reported.map((r) => `${r.userId}|${r.workDate}`));
  ok(res, {
    month: m,
    rows: rows.map((r) => ({ ...r, ...flags(r), missedClockOut: !r.clockOutAt && r.workDate < today, reportSubmitted: hasReport.has(`${r.userId}|${r.workDate}`) })),
  });
});

/** Management fixes a missed or wrong clock-out time, with a note. */
renamyRouter.patch('/attendance/:id', requirePermission('records.override'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { clockOutTime, note } = z.object({ clockOutTime: z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM'), note: z.string().trim().min(3).max(300) }).parse(req.body);
  const [a] = await db.select().from(attendance).where(eq(attendance.id, id));
  if (!a) throw notFound('Record not found');
  const clockOutAt = new Date(`${a.workDate}T${clockOutTime}:00+01:00`); // Lagos is UTC+1 all year
  if (clockOutAt <= a.clockInAt) throw badRequest('Clock-out must be after clock-in');
  await db.update(attendance).set({ clockOutAt, adjustedById: req.user!.id, adjustmentNote: note }).where(eq(attendance.id, id));
  await audit(req, { action: 'renamy.attendance_adjusted', entity: 'attendance', entityId: id, before: a, after: { clockOutAt, note } });
  ok(res, { updated: true });
});

