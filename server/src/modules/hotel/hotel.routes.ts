import { Router, type Request } from 'express';
import { z } from 'zod';
import { and, asc, between, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { db, type Tx } from '../../db/client.js';
import { companies, hotelBookings, hotelDayReports, hotelRates, hotelRooms, users } from '../../db/schema.js';
import { authenticate, requireBusiness, requirePermission } from '../../core/auth.js';
import { badRequest, conflict, forbidden, notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { hasPermission } from '../../core/permissions.js';
import { addDays, lagosDate } from '../../core/time.js';

export const hotelRouter = Router();
hotelRouter.use(authenticate, requireBusiness('HOTEL'));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const STAYS = ['H2', 'H3', 'H6', 'NIGHT'] as const;

let hotelIdCache: string | null = null;
async function hotelId() {
  if (hotelIdCache) return hotelIdCache;
  const [c] = await db.select({ id: companies.id }).from(companies).where(eq(companies.code, 'HOTEL'));
  if (!c) throw notFound('Hotel not set up');
  return (hotelIdCache = c.id);
}

/** Staff can enter today or yesterday (a 1am guest goes on the previous day). Super Admin any past date. */
function allowedDate(req: Request, requested: string | undefined) {
  const today = lagosDate();
  const date = requested ?? today;
  if (date > today) throw badRequest('Date cannot be in the future');
  if (!hasPermission(req.user!.role, 'records.override') && date < addDays(today, -1)) throw forbidden('You can only enter today\'s or yesterday\'s bookings.');
  return date;
}

async function currentRates(on: string) {
  return db.select({ roomType: hotelRates.roomType, stay: hotelRates.stay, price: hotelRates.price, effectiveFrom: hotelRates.effectiveFrom })
    .from(hotelRates)
    .where(and(lte(hotelRates.effectiveFrom, on), or(isNull(hotelRates.effectiveTo), gte(hotelRates.effectiveTo, on))));
}

const bookingCols = {
  id: hotelBookings.id, businessDate: hotelBookings.businessDate, roomId: hotelBookings.roomId, roomNumber: hotelRooms.number,
  roomType: hotelRooms.type, stay: hotelBookings.stay, referencePrice: hotelBookings.referencePrice, amount: hotelBookings.amount,
  note: hotelBookings.note, status: hotelBookings.status, cancelReason: hotelBookings.cancelReason, addedAfterSubmit: hotelBookings.addedAfterSubmit,
  recordedById: hotelBookings.recordedById, recordedByName: users.fullName, createdAt: hotelBookings.createdAt, updatedAt: hotelBookings.updatedAt,
  source: hotelBookings.source,
};

async function dayData(date: string, userId: string) {
  const hid = await hotelId();
  const bookings = await db.select(bookingCols).from(hotelBookings)
    .innerJoin(hotelRooms, eq(hotelRooms.id, hotelBookings.roomId))
    .leftJoin(users, eq(users.id, hotelBookings.recordedById))
    .where(and(eq(hotelBookings.companyId, hid), eq(hotelBookings.businessDate, date)))
    .orderBy(asc(hotelBookings.createdAt));
  const [report] = await db.select({
    id: hotelDayReports.id, total: hotelDayReports.total, bookingCount: hotelDayReports.bookingCount, submittedAt: hotelDayReports.submittedAt,
    submittedByName: users.fullName, source: hotelDayReports.source,
  }).from(hotelDayReports).leftJoin(users, eq(users.id, hotelDayReports.submittedById))
    .where(and(eq(hotelDayReports.companyId, hid), eq(hotelDayReports.businessDate, date)));
  const active = bookings.filter((b) => b.status === 'ACTIVE');
  const today = lagosDate();
  return {
    date, bookings: bookings.map((b) => ({ ...b, canSelfEdit: b.recordedById === userId && lagosDate(b.createdAt) === today })),
    total: active.reduce((s, b) => s + b.amount, 0), count: active.length, report: report ?? null,
  };
}

/** Keeps a submitted day's total right when a late booking is added or one is cancelled. */
async function refreshDayTotal(tx: Tx, companyId: string, date: string) {
  const [{ total, n }] = await tx.select({ total: sql<number>`coalesce(sum(${hotelBookings.amount}),0)::int`, n: sql<number>`count(*)::int` })
    .from(hotelBookings).where(and(eq(hotelBookings.companyId, companyId), eq(hotelBookings.businessDate, date), eq(hotelBookings.status, 'ACTIVE')));
  await tx.update(hotelDayReports).set({ total, bookingCount: n }).where(and(eq(hotelDayReports.companyId, companyId), eq(hotelDayReports.businessDate, date)));
}

// ---------- Rooms and rates ----------
hotelRouter.get('/rooms', requirePermission('hotel.read'), async (_req, res) => {
  const rooms = await db.select({ id: hotelRooms.id, number: hotelRooms.number, type: hotelRooms.type })
    .from(hotelRooms).where(and(eq(hotelRooms.companyId, await hotelId()), eq(hotelRooms.active, true))).orderBy(asc(hotelRooms.sortOrder));
  ok(res, { rooms, rates: await currentRates(lagosDate()) });
});

const rateBody = z.object({ roomType: z.enum(['STANDARD', 'SUITE']), stay: z.enum(STAYS), price: z.coerce.number().int().min(0).max(10_000_000) });
hotelRouter.post('/rates', requirePermission('settings.manage'), async (req, res) => {
  const { roomType, stay, price } = rateBody.parse(req.body);
  const today = lagosDate();
  await db.transaction(async (tx) => {
    // Old rate ends yesterday, new rate starts today. Past bookings keep the price they were recorded with.
    await tx.update(hotelRates).set({ effectiveTo: addDays(today, -1) })
      .where(and(eq(hotelRates.roomType, roomType), eq(hotelRates.stay, stay), isNull(hotelRates.effectiveTo), lte(hotelRates.effectiveFrom, addDays(today, -1))));
    await tx.delete(hotelRates).where(and(eq(hotelRates.roomType, roomType), eq(hotelRates.stay, stay), eq(hotelRates.effectiveFrom, today)));
    await tx.insert(hotelRates).values({ roomType, stay, price, effectiveFrom: today, createdById: req.user!.id });
    await audit(req, { action: 'hotel.rate_changed', entity: 'hotel_rate', after: { roomType, stay, price, from: today } }, tx);
  });
  ok(res, { rates: await currentRates(today) });
});

// ---------- Days ----------
hotelRouter.get('/today', requirePermission('hotel.read'), async (req, res) => {
  const today = lagosDate();
  ok(res, { businessDate: today, yesterday: addDays(today, -1), today: await dayData(today, req.user!.id), yesterdayData: await dayData(addDays(today, -1), req.user!.id) });
});

hotelRouter.get('/days/:date', requirePermission('hotel.read'), async (req, res) => {
  ok(res, await dayData(isoDate.parse(req.params.date), req.user!.id));
});

hotelRouter.get('/days', requirePermission('hotel.read'), async (req, res) => {
  const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
  const to = q.to ?? lagosDate();
  const from = q.from ?? addDays(to, -30);
  const hid = await hotelId();
  const totals = await db.select({
    date: hotelBookings.businessDate, total: sql<number>`coalesce(sum(${hotelBookings.amount}),0)::int`, count: sql<number>`count(*)::int`,
  }).from(hotelBookings)
    .where(and(eq(hotelBookings.companyId, hid), eq(hotelBookings.status, 'ACTIVE'), between(hotelBookings.businessDate, from, to)))
    .groupBy(hotelBookings.businessDate);
  const reports = await db.select({ date: hotelDayReports.businessDate, submittedByName: users.fullName })
    .from(hotelDayReports).leftJoin(users, eq(users.id, hotelDayReports.submittedById))
    .where(and(eq(hotelDayReports.companyId, hid), between(hotelDayReports.businessDate, from, to)));
  const byDate = new Map<string, { date: string; total: number; count: number; submitted: boolean; submittedByName: string | null }>();
  for (const t of totals) byDate.set(t.date, { ...t, submitted: false, submittedByName: null });
  for (const r of reports) byDate.set(r.date, { ...(byDate.get(r.date) ?? { date: r.date, total: 0, count: 0 }), submitted: true, submittedByName: r.submittedByName });
  ok(res, { from, to, days: [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date)) });
});

hotelRouter.post('/days/:date/submit', requirePermission('hotel.write'), async (req, res) => {
  const date = allowedDate(req, isoDate.parse(req.params.date));
  const hid = await hotelId();
  const data = await dayData(date, req.user!.id);
  if (data.report) throw conflict(`This day's report was already submitted by ${data.report.submittedByName ?? 'someone'}.`);
  await db.insert(hotelDayReports).values({ companyId: hid, businessDate: date, total: data.total, bookingCount: data.count, submittedById: req.user!.id });
  await audit(req, { action: 'hotel.day_submitted', entity: 'hotel_day', entityId: date, after: { total: data.total, count: data.count } });
  ok(res, await dayData(date, req.user!.id), 201);
});

// ---------- Bookings ----------
const bookingBody = z.object({
  businessDate: isoDate.optional(),
  roomId: z.string().uuid(),
  stay: z.enum(STAYS).nullable(),
  amount: z.coerce.number().int('Whole naira only').min(0).max(10_000_000),
  note: z.string().trim().max(500).nullable().optional(),
  idempotencyKey: z.string().min(8).max(100).optional(),
});

async function loadRoom(roomId: string) {
  const [room] = await db.select().from(hotelRooms).where(and(eq(hotelRooms.id, roomId), eq(hotelRooms.companyId, await hotelId()), eq(hotelRooms.active, true)));
  if (!room) throw badRequest('Choose one of the hotel rooms', [{ field: 'roomId', message: 'Choose a room' }]);
  return room;
}
async function referencePrice(roomType: 'STANDARD' | 'SUITE', stay: (typeof STAYS)[number] | null, on: string) {
  if (!stay) return null;
  const r = (await currentRates(on)).find((x) => x.roomType === roomType && x.stay === stay);
  return r?.price ?? null;
}

hotelRouter.post('/bookings', requirePermission('hotel.write'), async (req, res) => {
  const input = bookingBody.parse(req.body);
  const date = allowedDate(req, input.businessDate);
  const hid = await hotelId();
  if (input.idempotencyKey) {
    const [dupe] = await db.select({ id: hotelBookings.id }).from(hotelBookings).where(eq(hotelBookings.idempotencyKey, input.idempotencyKey));
    if (dupe) return ok(res, { ...(await dayData(date, req.user!.id)), duplicate: true });
  }
  const room = await loadRoom(input.roomId);
  const ref = await referencePrice(room.type, input.stay, lagosDate());
  await db.transaction(async (tx) => {
    const [submitted] = await tx.select({ id: hotelDayReports.id }).from(hotelDayReports).where(and(eq(hotelDayReports.companyId, hid), eq(hotelDayReports.businessDate, date)));
    const [b] = await tx.insert(hotelBookings).values({
      companyId: hid, businessDate: date, roomId: room.id, stay: input.stay, referencePrice: ref, amount: input.amount,
      note: input.note || null, recordedById: req.user!.id, addedAfterSubmit: !!submitted, idempotencyKey: input.idempotencyKey ?? null,
    }).returning({ id: hotelBookings.id });
    if (submitted) await refreshDayTotal(tx, hid, date);
    await audit(req, { action: 'hotel.booking_added', entity: 'hotel_booking', entityId: b.id, after: { date, room: room.number, stay: input.stay, amount: input.amount, referencePrice: ref, note: input.note } }, tx);
  });
  ok(res, await dayData(date, req.user!.id), 201);
});

async function editableBooking(req: Request, id: string) {
  const [b] = await db.select().from(hotelBookings).where(and(eq(hotelBookings.id, id), eq(hotelBookings.companyId, await hotelId())));
  if (!b) throw notFound('Booking not found');
  const sameDayOwner = b.recordedById === req.user!.id && lagosDate(b.createdAt) === lagosDate();
  if (!hasPermission(req.user!.role, 'records.override') && !sameDayOwner) throw forbidden('Only the Super Admin can change this booking now.');
  return b;
}

const editBody = bookingBody.omit({ businessDate: true, idempotencyKey: true }).extend({ reason: z.string().trim().min(3, 'Say what you changed and why').max(300) });
hotelRouter.put('/bookings/:id', requirePermission('hotel.write'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = editBody.parse(req.body);
  const b = await editableBooking(req, id);
  if (b.status !== 'ACTIVE') throw conflict('This booking was cancelled');
  const room = await loadRoom(input.roomId);
  const ref = input.stay === b.stay && room.id === b.roomId ? b.referencePrice : await referencePrice(room.type, input.stay, lagosDate());
  await db.transaction(async (tx) => {
    await tx.update(hotelBookings).set({ roomId: room.id, stay: input.stay, amount: input.amount, note: input.note || null, referencePrice: ref }).where(eq(hotelBookings.id, id));
    await refreshDayTotal(tx, b.companyId, b.businessDate);
    await audit(req, { action: 'hotel.booking_changed', entity: 'hotel_booking', entityId: id, before: b, after: { ...input, referencePrice: ref } }, tx);
  });
  ok(res, await dayData(b.businessDate, req.user!.id));
});

hotelRouter.post('/bookings/:id/cancel', requirePermission('hotel.write'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().trim().min(3, 'Please give a reason').max(300) }).parse(req.body);
  const b = await editableBooking(req, id);
  if (b.status !== 'ACTIVE') throw conflict('Already cancelled');
  await db.transaction(async (tx) => {
    await tx.update(hotelBookings).set({ status: 'CANCELLED', cancelReason: reason }).where(eq(hotelBookings.id, id));
    await refreshDayTotal(tx, b.companyId, b.businessDate);
    await audit(req, { action: 'hotel.booking_cancelled', entity: 'hotel_booking', entityId: id, before: b, after: { reason } }, tx);
  });
  ok(res, await dayData(b.businessDate, req.user!.id));
});

/** Negotiated prices for management review: bookings paid below the reference price. */
hotelRouter.get('/negotiated', requirePermission('analytics.read'), async (req, res) => {
  const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(req.query);
  const to = q.to ?? lagosDate();
  const from = q.from ?? addDays(to, -30);
  const rows = await db.select(bookingCols).from(hotelBookings)
    .innerJoin(hotelRooms, eq(hotelRooms.id, hotelBookings.roomId)).leftJoin(users, eq(users.id, hotelBookings.recordedById))
    .where(and(eq(hotelBookings.companyId, await hotelId()), eq(hotelBookings.status, 'ACTIVE'), between(hotelBookings.businessDate, from, to),
      sql`${hotelBookings.referencePrice} is not null and ${hotelBookings.amount} < ${hotelBookings.referencePrice}`))
    .orderBy(desc(hotelBookings.businessDate));
  ok(res, { from, to, bookings: rows });
});
