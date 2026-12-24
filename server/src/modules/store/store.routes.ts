import { Router, type Request } from 'express';
import { z } from 'zod';
import { and, asc, between, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { companies, correctionRequests, storeReportRevisions, storeReports, users } from '../../db/schema.js';
import { authenticate, requireBusiness, requirePermission } from '../../core/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { hasPermission } from '../../core/permissions.js';
import { addDays, lagosDate } from '../../core/time.js';

export const storeRouter = Router();
storeRouter.use(authenticate, requireBusiness('STORE'));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const naira = (max = 1_000_000_000) => z.coerce.number().int('Whole naira only').min(0, 'Cannot be negative').max(max);

const reportInput = z.object({
  businessDate: isoDate.optional(),
  pos: naira(),
  cash: naira(),
  system: naira(),
  margin: z.coerce.number().int('Whole naira only').min(-1_000_000_000).max(1_000_000_000),
  transactions: z.coerce.number().int().min(0).max(100_000),
  snooker: naira().nullable(), // null = "--" (no snooker)
  expenses: naira().nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  discrepancyReason: z.string().trim().max(1000).nullable().optional(),
  idempotencyKey: z.string().min(8).max(100).optional(),
});
type ReportInput = z.infer<typeof reportInput>;

let storeIdCache: string | null = null;
async function storeId() {
  if (storeIdCache) return storeIdCache;
  const [c] = await db.select({ id: companies.id }).from(companies).where(eq(companies.code, 'STORE'));
  if (!c) throw notFound('Store not set up');
  return (storeIdCache = c.id);
}

/**
 * POS + Cash + Expenses paid from the till should equal System (as in the store's spreadsheets since 2023).
 * Excess when the money accounted for is more than System, Shortage when less.
 */
export function checkDiscrepancy(pos: number, cash: number, system: number, expenses = 0) {
  const calculated = pos + cash + expenses;
  const diff = calculated - system;
  return { calculated, diff, excess: diff > 0 ? diff : null, shortage: diff < 0 ? -diff : null };
}

function prepare(input: ReportInput) {
  const d = checkDiscrepancy(input.pos, input.cash, input.system, input.expenses ?? 0);
  const reason = input.discrepancyReason?.trim() || null;
  if (d.diff !== 0 && (!reason || reason.length < 3)) {
    throw badRequest('POS + Cash + Expenses does not match System. Please give a reason.', [
      { field: 'discrepancyReason', message: 'Explain why POS + Cash + Expenses does not match System' },
    ]);
  }
  return {
    pos: input.pos, cash: input.cash, system: input.system, margin: input.margin, transactions: input.transactions,
    snooker: input.snooker, expenses: input.expenses ?? null, notes: input.notes?.trim() || null,
    excess: d.excess, shortage: d.shortage, discrepancyReason: d.diff === 0 ? null : reason,
  };
}

function allowedDate(req: Request, requested: string | undefined) {
  const today = lagosDate();
  const date = requested ?? today;
  if (date > today) throw badRequest('Business date cannot be in the future');
  // Staff can submit today's report, or yesterday's if they missed it. Super Admin can enter any past date.
  if (!hasPermission(req.user!.role, 'records.override') && date < addDays(today, -1)) {
    throw forbidden('You can only submit today\'s or yesterday\'s report. Ask the Super Admin to enter older reports.');
  }
  return date;
}

const reportColumns = {
  id: storeReports.id, businessDate: storeReports.businessDate, pos: storeReports.pos, cash: storeReports.cash,
  system: storeReports.system, margin: storeReports.margin, transactions: storeReports.transactions,
  snooker: storeReports.snooker, expenses: storeReports.expenses, shortage: storeReports.shortage, excess: storeReports.excess,
  notes: storeReports.notes, discrepancyReason: storeReports.discrepancyReason, status: storeReports.status,
  version: storeReports.version, submittedAt: storeReports.submittedAt, updatedAt: storeReports.updatedAt,
  source: storeReports.source, submittedById: storeReports.submittedById, submittedByName: users.fullName,
};

async function loadReport(where: ReturnType<typeof eq>) {
  const [r] = await db.select(reportColumns).from(storeReports).leftJoin(users, eq(storeReports.submittedById, users.id)).where(where).limit(1);
  return r ?? null;
}

async function pendingCorrection(reportId: string) {
  const [c] = await db.select({ id: correctionRequests.id, status: correctionRequests.status, reason: correctionRequests.reason, requestedById: correctionRequests.requestedById })
    .from(correctionRequests)
    .where(and(eq(correctionRequests.entityType, 'STORE_REPORT'), eq(correctionRequests.entityId, reportId), sql`${correctionRequests.status} in ('PENDING','ALLOWED')`))
    .orderBy(desc(correctionRequests.createdAt)).limit(1);
  return c ?? null;
}

/** Staff can fix their own report themselves until midnight (Lagos time) on the day they submitted it. */
export function sameDayOwner(ownerId: string | null, submittedAt: Date, userId: string) {
  return ownerId === userId && lagosDate(submittedAt) === lagosDate();
}

// ---------- Read ----------
storeRouter.get('/reports/today', requirePermission('store.read'), async (_req, res) => {
  const today = lagosDate();
  const report = await loadReport(and(eq(storeReports.companyId, await storeId()), eq(storeReports.businessDate, today))!);
  ok(res, {
    businessDate: today, yesterday: addDays(today, -1), report, correction: report ? await pendingCorrection(report.id) : null,
    canSelfEdit: !!report && sameDayOwner(report.submittedById, report.submittedAt, _req.user!.id),
  });
});

const listQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });
storeRouter.get('/reports', requirePermission('store.read'), async (req, res) => {
  const q = listQuery.parse(req.query);
  const to = q.to ?? lagosDate();
  const from = q.from ?? addDays(to, -30);
  if (from > to) throw badRequest('"From" date must be before "To" date');
  const rows = await db.select(reportColumns).from(storeReports).leftJoin(users, eq(storeReports.submittedById, users.id))
    .where(and(eq(storeReports.companyId, await storeId()), between(storeReports.businessDate, from, to)))
    .orderBy(desc(storeReports.businessDate)).limit(400);
  ok(res, { from, to, reports: rows });
});

storeRouter.get('/reports/by-date/:date', requirePermission('store.read'), async (req, res) => {
  const date = isoDate.parse(req.params.date);
  const report = await loadReport(and(eq(storeReports.companyId, await storeId()), eq(storeReports.businessDate, date))!);
  if (!report) throw notFound('No report for this date');
  const revisions = await db.select({
    id: storeReportRevisions.id, version: storeReportRevisions.version, data: storeReportRevisions.data,
    reason: storeReportRevisions.reason, createdAt: storeReportRevisions.createdAt, changedByName: users.fullName,
  }).from(storeReportRevisions).leftJoin(users, eq(storeReportRevisions.changedById, users.id))
    .where(eq(storeReportRevisions.reportId, report.id)).orderBy(asc(storeReportRevisions.version));
  ok(res, { report, revisions, correction: await pendingCorrection(report.id), canSelfEdit: sameDayOwner(report.submittedById, report.submittedAt, req.user!.id) });
});

// ---------- Submit ----------
storeRouter.post('/reports', requirePermission('store.submit'), async (req, res) => {
  const input = reportInput.parse(req.body);
  const businessDate = allowedDate(req, input.businessDate);
  const companyId = await storeId();

  // A retried submission from a phone that lost signal returns the original, never a duplicate.
  if (input.idempotencyKey) {
    const existing = await loadReport(eq(storeReports.idempotencyKey, input.idempotencyKey));
    if (existing) return ok(res, { report: existing, duplicate: true });
  }
  const already = await loadReport(and(eq(storeReports.companyId, companyId), eq(storeReports.businessDate, businessDate))!);
  if (already) {
    throw conflict(`The report for this day was already submitted by ${already.submittedByName ?? 'someone'}. Use "Request correction" if something is wrong.`, { reportId: already.id });
  }

  const values = prepare(input);
  try {
    const [created] = await db.insert(storeReports).values({
      ...values, companyId, businessDate, submittedById: req.user!.id, idempotencyKey: input.idempotencyKey ?? null,
    }).returning({ id: storeReports.id });
    await audit(req, { action: 'store.report_submitted', entity: 'store_report', entityId: created.id, after: { businessDate, ...values } });
    ok(res, { report: await loadReport(eq(storeReports.id, created.id)) }, 201);
  } catch (e) {
    // Two phones submitting at the same moment: the database's unique rule lets only one through.
    if ((e as { cause?: { code?: string }; code?: string }).cause?.code === '23505' || (e as { code?: string }).code === '23505') {
      throw conflict('The report for this day was just submitted by someone else.');
    }
    throw e;
  }
});

// ---------- Corrections ----------
const reasonBody = z.object({ reason: z.string().trim().min(3, 'Please give a reason').max(500) });

storeRouter.post('/reports/:id/correction-request', requirePermission('store.read'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = reasonBody.parse(req.body);
  const report = await loadReport(eq(storeReports.id, id));
  if (!report) throw notFound('Report not found');
  if (await pendingCorrection(id)) throw conflict('A correction is already pending for this report');
  const [c] = await db.insert(correctionRequests).values({
    entityType: 'STORE_REPORT', entityId: id, companyId: await storeId(), reason, requestedById: req.user!.id,
  }).returning({ id: correctionRequests.id });
  await audit(req, { action: 'store.correction_requested', entity: 'store_report', entityId: id, after: { reason } });
  ok(res, { correctionId: c.id }, 201);
});

/** Edit a submitted report: Super Admin any time (reason required); staff the same day, or after management allows their request. */
const editBody = reportInput.omit({ businessDate: true, idempotencyKey: true }).extend({ changeReason: z.string().trim().min(3, 'Please say what you changed and why').max(500) });

storeRouter.put('/reports/:id', requirePermission('store.read'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = editBody.parse(req.body);
  const user = req.user!;
  const [current] = await db.select().from(storeReports).where(eq(storeReports.id, id));
  if (!current) throw notFound('Report not found');

  const correction = await pendingCorrection(id);
  const manager = hasPermission(user.role, 'records.override');
  const allowedCorrection = current.status === 'CORRECTION_ALLOWED' && correction?.status === 'ALLOWED' && correction.requestedById === user.id;
  if (!manager && !allowedCorrection && !sameDayOwner(current.submittedById, current.submittedAt, user.id)) {
    throw forbidden('This report is locked. Request a correction first.');
  }

  const values = prepare(input);
  await db.transaction(async (tx) => {
    await tx.insert(storeReportRevisions).values({
      reportId: id, version: current.version,
      data: {
        pos: current.pos, cash: current.cash, system: current.system, margin: current.margin, transactions: current.transactions,
        snooker: current.snooker, expenses: current.expenses, shortage: current.shortage, excess: current.excess,
        notes: current.notes, discrepancyReason: current.discrepancyReason,
      },
      reason: input.changeReason, changedById: user.id,
    });
    await tx.update(storeReports).set({ ...values, status: 'SUBMITTED', version: current.version + 1 }).where(eq(storeReports.id, id));
    if (correction?.status === 'ALLOWED') await tx.update(correctionRequests).set({ status: 'USED' }).where(eq(correctionRequests.id, correction.id));
    await audit(req, { action: 'store.report_corrected', entity: 'store_report', entityId: id, before: current, after: { ...values, reason: input.changeReason } }, tx);
  });
  ok(res, { report: await loadReport(eq(storeReports.id, id)) });
});

/** Super Admin only: remove a report (e.g. entered for the wrong day). A full copy is kept in the audit log. */
storeRouter.delete('/reports/:id', requirePermission('settings.manage'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = reasonBody.parse(req.body ?? {});
  const [current] = await db.select().from(storeReports).where(eq(storeReports.id, id));
  if (!current) throw notFound('Report not found');
  const revisions = await db.select().from(storeReportRevisions).where(eq(storeReportRevisions.reportId, id));
  await db.transaction(async (tx) => {
    await tx.delete(correctionRequests).where(and(eq(correctionRequests.entityType, 'STORE_REPORT'), eq(correctionRequests.entityId, id)));
    await tx.delete(storeReports).where(eq(storeReports.id, id));
    await audit(req, { action: 'store.report_deleted', entity: 'store_report', entityId: id, before: { report: current, revisions }, after: { reason } }, tx);
  });
  ok(res, { deleted: true });
});

// Management: see and decide correction requests
storeRouter.get('/corrections', requirePermission('corrections.decide'), async (_req, res) => {
  const rows = await db.select({
    id: correctionRequests.id, reportId: correctionRequests.entityId, reason: correctionRequests.reason, status: correctionRequests.status,
    createdAt: correctionRequests.createdAt, requestedByName: users.fullName, businessDate: storeReports.businessDate,
  }).from(correctionRequests)
    .innerJoin(storeReports, eq(storeReports.id, correctionRequests.entityId))
    .leftJoin(users, eq(users.id, correctionRequests.requestedById))
    .where(and(eq(correctionRequests.entityType, 'STORE_REPORT'), eq(correctionRequests.status, 'PENDING')))
    .orderBy(asc(correctionRequests.createdAt));
  ok(res, rows);
});

const decideBody = z.object({ decision: z.enum(['ALLOW', 'DECLINE']), note: z.string().trim().max(300).optional() });
storeRouter.post('/corrections/:id/decide', requirePermission('corrections.decide'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { decision, note } = decideBody.parse(req.body);
  const [c] = await db.select().from(correctionRequests).where(and(eq(correctionRequests.id, id), eq(correctionRequests.entityType, 'STORE_REPORT')));
  if (!c) throw notFound('Request not found');
  if (c.status !== 'PENDING') throw conflict('This request was already decided');
  await db.transaction(async (tx) => {
    await tx.update(correctionRequests).set({
      status: decision === 'ALLOW' ? 'ALLOWED' : 'DECLINED', decidedById: req.user!.id, decidedAt: new Date(), decisionNote: note ?? null,
    }).where(eq(correctionRequests.id, id));
    if (decision === 'ALLOW') await tx.update(storeReports).set({ status: 'CORRECTION_ALLOWED' }).where(eq(storeReports.id, c.entityId));
    await audit(req, { action: decision === 'ALLOW' ? 'store.correction_allowed' : 'store.correction_declined', entity: 'store_report', entityId: c.entityId, after: { note } }, tx);
  });
  ok(res, { decided: true });
});
