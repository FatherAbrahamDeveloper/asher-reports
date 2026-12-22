/**
 * Loads the old spreadsheet records (server/data/history.json) into the database.
 *
 *   npm run import:history              -> shows what would be imported, changes nothing
 *   npm run import:history:apply        -> imports (works the same in PowerShell, CMD and bash)
 *
 * Safe to run again: it first removes anything it imported before, then imports afresh.
 * Records entered in the app are never touched. If a day already has an app report, the spreadsheet day is skipped.
 * The imprest book is only imported while no imprest entries have been made in the app.
 */
import fs from 'node:fs';
import path from 'node:path';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, pool, type Tx } from './client.js';
import {
  companies, expenseCategories, expenseHistory, hotelBookings, hotelDayReports, hotelRooms, imprestEntries, receiptCounters, storeReports,
} from './schema.js';

type StoreRow = { date: string; pos: number; system: number; cash: number; margin: number | null; expenses: number | null; shortage: number | null; excess: number | null; transactions: number | null; snooker: number | null; notes: string | null; ref: string };
type Booking = { date: string; room: string | null; amount: number; ref: string };
type HotelExpense = { date: string; category: string; amount: number; ref: string };
type Imprest = { date: string; type: 'OPENING' | 'RECEIVED' | 'EXPENSE'; description: string; amount: number; receiptNo: string; category: string | null; expenseFor: 'STORE' | 'HOTEL' | 'GENERAL' | null; ref: string };
type History = { summary: unknown; store: StoreRow[]; hotel: { bookings: Booking[]; days: string[]; expenses: HotelExpense[] }; imprest: Imprest[]; issues: string[] };

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const file = args.find((a) => !a.startsWith('--')) ?? path.resolve(process.cwd(), 'data/history.json');
if (!fs.existsSync(file)) {
  console.error(`Cannot find ${file}. Put history.json in server/data/ (or pass its path).`);
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(file, 'utf8')) as History;
const naira = (n: number) => `₦${n.toLocaleString('en-NG')}`;

async function chunked<T>(rows: T[], size: number, fn: (part: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += size) await fn(rows.slice(i, i + size));
}

async function companyId(tx: Tx, code: 'STORE' | 'HOTEL') {
  const [c] = await tx.select({ id: companies.id }).from(companies).where(eq(companies.code, code));
  if (!c) throw new Error(`${code} business missing. Run "npm run db:seed" first.`);
  return c.id;
}

async function run(tx: Tx) {
  const storeId = await companyId(tx, 'STORE');
  const hotelId = await companyId(tx, 'HOTEL');

  // 1. Remove anything from an earlier import, so running twice never doubles up.
  await tx.delete(storeReports).where(eq(storeReports.source, 'IMPORT'));
  await tx.delete(hotelBookings).where(eq(hotelBookings.source, 'IMPORT'));
  await tx.delete(hotelDayReports).where(eq(hotelDayReports.source, 'IMPORT'));
  await tx.delete(expenseHistory);

  // 2. Store: skip days that already have a report entered in the app.
  const appStoreDays = new Set((await tx.select({ d: storeReports.businessDate }).from(storeReports).where(eq(storeReports.companyId, storeId))).map((r) => r.d));
  const storeRows = data.store.filter((r) => !appStoreDays.has(r.date));
  await chunked(storeRows, 500, (part) => tx.insert(storeReports).values(part.map((r) => ({
    companyId: storeId, businessDate: r.date, pos: r.pos, cash: r.cash, system: r.system, margin: r.margin, transactions: r.transactions,
    snooker: r.snooker, expenses: r.expenses, shortage: r.shortage, excess: r.excess, notes: r.notes, discrepancyReason: null,
    source: 'IMPORT' as const, importRef: r.ref, submittedAt: new Date(`${r.date}T21:00:00+01:00`),
  }))));

  // 3. Hotel rooms used in the past but not now (305, and bookings with no room written down) are kept, switched off.
  await tx.insert(hotelRooms).values([
    { companyId: hotelId, number: '305', type: 'STANDARD', active: false, sortOrder: 5 },
    { companyId: hotelId, number: 'Not recorded', type: 'STANDARD', active: false, sortOrder: 99 },
  ]).onConflictDoNothing();
  await tx.update(hotelRooms).set({ sortOrder: 6 }).where(and(eq(hotelRooms.companyId, hotelId), eq(hotelRooms.number, '306')));
  const rooms = new Map((await tx.select({ id: hotelRooms.id, number: hotelRooms.number }).from(hotelRooms).where(eq(hotelRooms.companyId, hotelId))).map((r) => [r.number, r.id]));
  const unknownRooms = [...new Set(data.hotel.bookings.map((b) => b.room ?? 'Not recorded').filter((n) => !rooms.has(n)))];
  if (unknownRooms.length) {
    await tx.insert(hotelRooms).values(unknownRooms.map((n) => ({ companyId: hotelId, number: n, type: 'STANDARD' as const, active: false, sortOrder: 98 })));
    for (const r of await tx.select({ id: hotelRooms.id, number: hotelRooms.number }).from(hotelRooms).where(inArray(hotelRooms.number, unknownRooms))) rooms.set(r.number, r.id);
  }

  const appHotelDays = new Set((await tx.select({ d: hotelDayReports.businessDate }).from(hotelDayReports).where(eq(hotelDayReports.companyId, hotelId))).map((r) => r.d));
  const appBookingDays = new Set((await tx.select({ d: hotelBookings.businessDate }).from(hotelBookings).where(eq(hotelBookings.companyId, hotelId))).map((r) => r.d));
  const skipHotel = (d: string) => appHotelDays.has(d) || appBookingDays.has(d);
  const bookings = data.hotel.bookings.filter((b) => !skipHotel(b.date));
  await chunked(bookings, 500, (part) => tx.insert(hotelBookings).values(part.map((b) => ({
    companyId: hotelId, businessDate: b.date, roomId: rooms.get(b.room ?? 'Not recorded')!, stay: null, referencePrice: null, amount: b.amount,
    source: 'IMPORT' as const, importRef: b.ref, createdAt: new Date(`${b.date}T12:00:00+01:00`),
  }))));
  const totals = new Map<string, { total: number; n: number }>();
  for (const b of bookings) {
    const t = totals.get(b.date) ?? { total: 0, n: 0 };
    totals.set(b.date, { total: t.total + b.amount, n: t.n + 1 });
  }
  const days = data.hotel.days.filter((d) => !skipHotel(d));
  await chunked(days, 500, (part) => tx.insert(hotelDayReports).values(part.map((d) => ({
    companyId: hotelId, businessDate: d, total: totals.get(d)?.total ?? 0, bookingCount: totals.get(d)?.n ?? 0,
    source: 'IMPORT' as const, submittedAt: new Date(`${d}T23:59:00+01:00`),
  }))));

  await chunked(data.hotel.expenses, 500, (part) => tx.insert(expenseHistory).values(part.map((e) => ({
    business: 'HOTEL' as const, expenseDate: e.date, category: e.category, amount: e.amount, importRef: e.ref,
  }))));

  // 4. Imprest book: only while the app's own book is empty, so balances are never mixed up.
  const [{ appImprest }] = await tx.select({ appImprest: sql<number>`count(*)::int` }).from(imprestEntries).where(eq(imprestEntries.source, 'APP'));
  let imprestNote = '';
  if (appImprest > 0) {
    imprestNote = `skipped: ${appImprest} imprest entr${appImprest === 1 ? 'y has' : 'ies have'} already been made in the app`;
  } else {
    await tx.delete(imprestEntries).where(eq(imprestEntries.source, 'IMPORT'));
    const catNames = [...new Set(data.imprest.map((e) => e.category).filter((c): c is string => !!c))];
    if (catNames.length) await tx.insert(expenseCategories).values(catNames.map((name) => ({ name }))).onConflictDoNothing();
    const cats = new Map((await tx.select({ id: expenseCategories.id, name: expenseCategories.name }).from(expenseCategories)).map((c) => [c.name, c.id]));
    await chunked(data.imprest, 500, (part) => tx.insert(imprestEntries).values(part.map((e, i) => ({
      entryDate: e.date, type: e.type, description: e.description, amount: e.amount, receiptNo: e.receiptNo,
      categoryId: e.category ? cats.get(e.category) ?? null : null, expenseFor: e.expenseFor, source: 'IMPORT' as const, importRef: e.ref,
      createdAt: new Date(new Date(`${e.date}T12:00:00+01:00`).getTime() + i * 1000), // keeps the sheet's order within a day
    }))));
    // Next receipt continues after the highest imported number for each year.
    const maxByPrefix = new Map<string, number>();
    for (const e of data.imprest) {
      const m = /^(ASH\d{2})-(\d+)$/.exec(e.receiptNo);
      if (m) maxByPrefix.set(m[1], Math.max(maxByPrefix.get(m[1]) ?? 0, Number(m[2])));
    }
    for (const [prefix, last] of maxByPrefix) {
      await tx.insert(receiptCounters).values({ prefix, last }).onConflictDoUpdate({ target: receiptCounters.prefix, set: { last: sql`greatest(${receiptCounters.last}, ${last})` } });
    }
    imprestNote = `${data.imprest.length} entries`;
  }

  return {
    store: `${storeRows.length} days imported, ${data.store.length - storeRows.length} skipped (already entered in the app)`,
    hotel: `${bookings.length} bookings over ${days.length} days (nil days included), ${data.hotel.days.length - days.length} days skipped (already in the app); total ${naira(bookings.reduce((s, b) => s + b.amount, 0))}`,
    hotelExpenses: `${data.hotel.expenses.length} lines, ${naira(data.hotel.expenses.reduce((s, e) => s + e.amount, 0))}`,
    imprest: imprestNote,
  };
}

console.log(`Reading ${file}`);
console.log(JSON.stringify(data.summary, null, 2));
if (data.issues.length) {
  console.log(`\nItems flagged while reading the spreadsheets (${data.issues.length}):`);
  data.issues.forEach((i) => console.log(' -', i));
}

class DryRun extends Error {}
try {
  const result = await db.transaction(async (tx) => {
    const r = await run(tx);
    if (!apply) throw Object.assign(new DryRun(), { result: r });
    return r;
  });
  console.log('\nImported:');
  console.log(result);
  if (!data.imprest.length || result.imprest.startsWith('skipped')) console.log('Note: imprest book', result.imprest);
} catch (e) {
  if (e instanceof DryRun) {
    console.log('\nTrial run only. Nothing was saved. This is what would be imported:');
    console.log((e as DryRun & { result: unknown }).result);
    console.log('\nTo import for real: npm run import:history:apply');
  } else {
    console.error('\nImport failed; nothing was saved.');
    console.error(e);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
