import { Router } from 'express';
import { z } from 'zod';
import { and, asc, between, eq, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { expenseCategories, imprestEntries, receiptCounters, users } from '../../db/schema.js';
import { authenticate, requirePermission } from '../../core/auth.js';
import { badRequest, conflict, notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { addDays, lagosDate } from '../../core/time.js';

// The imprest book: money received and money spent, with a balance the app works out. Management only.
export const imprestRouter = Router();
imprestRouter.use(authenticate, requirePermission('imprest.read'));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const prefixFor = (date: string) => `ASH${date.slice(2, 4)}`;

const entryCols = {
  id: imprestEntries.id, entryDate: imprestEntries.entryDate, type: imprestEntries.type, description: imprestEntries.description,
  categoryId: imprestEntries.categoryId, categoryName: expenseCategories.name, expenseFor: imprestEntries.expenseFor, amount: imprestEntries.amount,
  receiptNo: imprestEntries.receiptNo, paymentMethod: imprestEntries.paymentMethod, notes: imprestEntries.notes,
  recordedByName: users.fullName, cancelledAt: imprestEntries.cancelledAt, cancelReason: imprestEntries.cancelReason,
  createdAt: imprestEntries.createdAt, source: imprestEntries.source,
};
const signed = sql<number>`case when ${imprestEntries.type} = 'EXPENSE' then -${imprestEntries.amount} else ${imprestEntries.amount} end`;

async function balanceUpTo(date?: string) {
  const [{ b }] = await db.select({ b: sql<number>`coalesce(sum(${signed}),0)::int` }).from(imprestEntries)
    .where(and(isNull(imprestEntries.cancelledAt), date ? sql`${imprestEntries.entryDate} <= ${date}` : undefined));
  return b;
}

// ---------- Categories ----------
imprestRouter.get('/categories', async (_req, res) => {
  ok(res, await db.select({ id: expenseCategories.id, name: expenseCategories.name }).from(expenseCategories)
    .where(eq(expenseCategories.active, true)).orderBy(asc(expenseCategories.name)));
});
imprestRouter.post('/categories', requirePermission('imprest.write'), async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(2).max(60) }).parse(req.body);
  const [c] = await db.insert(expenseCategories).values({ name }).onConflictDoUpdate({ target: expenseCategories.name, set: { active: true } })
    .returning({ id: expenseCategories.id, name: expenseCategories.name });
  ok(res, c, 201);
});

// ---------- Entries ----------
imprestRouter.get('/entries', async (req, res) => {
  const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
  const to = q.to ?? lagosDate();
  const from = q.from ?? addDays(to, -30);
  const opening = await balanceUpTo(addDays(from, -1));
  const rows = await db.select(entryCols).from(imprestEntries)
    .leftJoin(expenseCategories, eq(expenseCategories.id, imprestEntries.categoryId))
    .leftJoin(users, eq(users.id, imprestEntries.recordedById))
    .where(between(imprestEntries.entryDate, from, to))
    .orderBy(asc(imprestEntries.entryDate), asc(imprestEntries.createdAt));
  let running = opening;
  const entries = rows.map((r) => {
    if (!r.cancelledAt) running += r.type === 'EXPENSE' ? -r.amount : r.amount;
    return { ...r, balance: running };
  });
  const [{ hasOpening }] = await db.select({ hasOpening: sql<boolean>`count(*) > 0` }).from(imprestEntries)
    .where(and(eq(imprestEntries.type, 'OPENING'), isNull(imprestEntries.cancelledAt)));
  ok(res, { from, to, openingBalance: opening, entries: entries.reverse(), currentBalance: await balanceUpTo(), hasOpening });
});

imprestRouter.get('/entries/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [e] = await db.select(entryCols).from(imprestEntries)
    .leftJoin(expenseCategories, eq(expenseCategories.id, imprestEntries.categoryId))
    .leftJoin(users, eq(users.id, imprestEntries.recordedById)).where(eq(imprestEntries.id, id));
  if (!e) throw notFound('Entry not found');
  ok(res, e);
});

const entryBody = z.object({
  entryDate: isoDate,
  type: z.enum(['OPENING', 'RECEIVED', 'EXPENSE']),
  description: z.string().trim().min(2, 'Describe the entry').max(300),
  categoryId: z.string().uuid().nullable().optional(),
  expenseFor: z.enum(['STORE', 'HOTEL', 'GENERAL']).nullable().optional(),
  amount: z.coerce.number().int('Whole naira only').min(1, 'Amount must be more than 0').max(1_000_000_000),
  paymentMethod: z.string().trim().max(50).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

imprestRouter.post('/entries', requirePermission('imprest.write'), async (req, res) => {
  const input = entryBody.parse(req.body);
  if (input.entryDate > lagosDate()) throw badRequest('Date cannot be in the future');
  if (input.type === 'EXPENSE' && !input.categoryId) throw badRequest('Choose a category', [{ field: 'categoryId', message: 'Choose a category' }]);
  if (input.type === 'EXPENSE' && !input.expenseFor) throw badRequest('Say which business it was for', [{ field: 'expenseFor', message: 'Choose Store, Hotel or Renamy/General' }]);
  if (input.type === 'OPENING') {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(imprestEntries).where(and(eq(imprestEntries.type, 'OPENING'), isNull(imprestEntries.cancelledAt)));
    if (n > 0) throw conflict('The starting balance has already been entered');
  }
  const created = await db.transaction(async (tx) => {
    const prefix = prefixFor(input.entryDate);
    const [{ last }] = await tx.insert(receiptCounters).values({ prefix, last: 1 })
      .onConflictDoUpdate({ target: receiptCounters.prefix, set: { last: sql`${receiptCounters.last} + 1` } })
      .returning({ last: receiptCounters.last });
    const receiptNo = `${prefix}-${String(last).padStart(4, '0')}`;
    const [e] = await tx.insert(imprestEntries).values({
      ...input, categoryId: input.type === 'EXPENSE' ? input.categoryId : null, expenseFor: input.type === 'EXPENSE' ? input.expenseFor : null,
      paymentMethod: input.paymentMethod || null, notes: input.notes || null, receiptNo, recordedById: req.user!.id,
    }).returning({ id: imprestEntries.id });
    await audit(req, { action: 'imprest.entry_added', entity: 'imprest_entry', entityId: e.id, after: { ...input, receiptNo } }, tx);
    return e;
  });
  ok(res, { id: created.id, currentBalance: await balanceUpTo() }, 201);
});

imprestRouter.post('/entries/:id/cancel', requirePermission('imprest.write'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().trim().min(3, 'Please give a reason').max(300) }).parse(req.body);
  const [e] = await db.select().from(imprestEntries).where(eq(imprestEntries.id, id));
  if (!e) throw notFound('Entry not found');
  if (e.cancelledAt) throw conflict('Already cancelled');
  await db.update(imprestEntries).set({ cancelledAt: new Date(), cancelReason: reason, cancelledById: req.user!.id }).where(eq(imprestEntries.id, id));
  await audit(req, { action: 'imprest.entry_cancelled', entity: 'imprest_entry', entityId: id, before: e, after: { reason } });
  ok(res, { currentBalance: await balanceUpTo() });
});

/** Set or correct the category and business of an expense (e.g. imported lines that weren't tagged). */
imprestRouter.patch('/entries/:id/tag', requirePermission('imprest.write'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = z.object({ categoryId: z.string().uuid().nullable().optional(), expenseFor: z.enum(['STORE', 'HOTEL', 'GENERAL']).nullable().optional() }).parse(req.body);
  const [e] = await db.select().from(imprestEntries).where(eq(imprestEntries.id, id));
  if (!e) throw notFound('Entry not found');
  if (e.type !== 'EXPENSE') throw badRequest('Only expenditure lines have a category and business');
  await db.update(imprestEntries).set(input).where(eq(imprestEntries.id, id));
  await audit(req, { action: 'imprest.entry_tagged', entity: 'imprest_entry', entityId: id, before: { categoryId: e.categoryId, expenseFor: e.expenseFor }, after: input });
  ok(res, { updated: true });
});

/** Continue the paper receipt numbers, e.g. ASH26 last used 93 → the next receipt is ASH26-0094. Super Admin only. */
imprestRouter.put('/counter', requirePermission('settings.manage'), async (req, res) => {
  const { prefix, last } = z.object({ prefix: z.string().regex(/^ASH\d{2}$/, 'e.g. ASH26'), last: z.coerce.number().int().min(0).max(9999) }).parse(req.body);
  const [{ used }] = await db.select({ used: sql<number>`coalesce(max(substring(${imprestEntries.receiptNo} from 7)::int),0)` }).from(imprestEntries)
    .where(sql`${imprestEntries.receiptNo} like ${prefix + '-%'}`);
  if (last < used) throw conflict(`Receipt ${prefix}-${String(used).padStart(4, '0')} is already used; the counter can't go below it.`);
  await db.insert(receiptCounters).values({ prefix, last }).onConflictDoUpdate({ target: receiptCounters.prefix, set: { last } });
  await audit(req, { action: 'imprest.counter_set', entity: 'receipt_counter', entityId: prefix, after: { last } });
  ok(res, { next: `${prefix}-${String(last + 1).padStart(4, '0')}` });
});

imprestRouter.get('/counter', async (_req, res) => {
  const prefix = prefixFor(lagosDate());
  const [c] = await db.select().from(receiptCounters).where(eq(receiptCounters.prefix, prefix));
  ok(res, { prefix, next: `${prefix}-${String((c?.last ?? 0) + 1).padStart(4, '0')}` });
});

/** Data for the "EXPENDITURE FOR … / CURRENT BALANCE" message. */
imprestRouter.get('/summary', async (req, res) => {
  const q = z.object({ from: isoDate, to: isoDate }).parse(req.query);
  const rows = await db.select({ description: imprestEntries.description, amount: imprestEntries.amount, entryDate: imprestEntries.entryDate })
    .from(imprestEntries)
    .where(and(eq(imprestEntries.type, 'EXPENSE'), isNull(imprestEntries.cancelledAt), between(imprestEntries.entryDate, q.from, q.to)))
    .orderBy(asc(imprestEntries.entryDate), asc(imprestEntries.createdAt));
  ok(res, { ...q, expenses: rows, total: rows.reduce((s, r) => s + r.amount, 0), currentBalance: await balanceUpTo() });
});
