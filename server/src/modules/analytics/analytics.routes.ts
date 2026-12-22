import { Router } from 'express';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { authenticate, requirePermission } from '../../core/auth.js';
import { badRequest } from '../../core/errors.js';
import { ok } from '../../core/http.js';
import { addDays, lagosDate } from '../../core/time.js';

// Management analytics. Each business is reported separately; nothing is silently added together.
export const analyticsRouter = Router();
analyticsRouter.use(authenticate, requirePermission('analytics.read'));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const rangeQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });

export function resolveRange(q: { from?: string; to?: string }) {
  const to = q.to ?? lagosDate();
  const from = q.from ?? addDays(to, -29);
  if (from > to) throw badRequest('"From" must be on or before "To"');
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  if (days > 3700) throw badRequest('Please choose a range of 10 years or less');
  return { from, to, days };
}
export const grainFor = (days: number) => (days <= 62 ? 'day' : days <= 400 ? 'week' : 'month') as 'day' | 'week' | 'month';

type Row = Record<string, unknown>;
const rows = async <T extends Row>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows as T[];
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

async function storeTotals(from: string, to: string) {
  const [r] = await rows(sql`
    select count(*)::int days, coalesce(sum(system),0)::bigint system, coalesce(sum(pos),0)::bigint pos, coalesce(sum(cash),0)::bigint cash,
      coalesce(sum(margin),0)::bigint margin, coalesce(sum(transactions),0)::bigint transactions, coalesce(sum(snooker),0)::bigint snooker,
      coalesce(sum(expenses),0)::bigint till_expenses, count(*) filter (where shortage > 0)::int shortage_days,
      count(*) filter (where excess > 0)::int excess_days, coalesce(sum(shortage),0)::bigint shortage, coalesce(sum(excess),0)::bigint excess
    from store_reports where business_date between ${from} and ${to}`);
  const best = await rows(sql`select business_date::text date, system from store_reports where business_date between ${from} and ${to} order by system desc limit 1`);
  const worst = await rows(sql`select business_date::text date, system from store_reports where business_date between ${from} and ${to} order by system asc limit 1`);
  const days = n(r.days);
  return {
    days, system: n(r.system), pos: n(r.pos), cash: n(r.cash), margin: n(r.margin), transactions: n(r.transactions), snooker: n(r.snooker),
    tillExpenses: n(r.till_expenses), shortageDays: n(r.shortage_days), excessDays: n(r.excess_days), shortage: n(r.shortage), excess: n(r.excess),
    avgDaily: days ? Math.round(n(r.system) / days) : 0, avgTransactions: days ? Math.round((n(r.transactions) / days) * 10) / 10 : 0,
    avgBasket: n(r.transactions) ? Math.round(n(r.system) / n(r.transactions)) : 0,
    marginPct: n(r.system) ? Math.round((n(r.margin) / n(r.system)) * 1000) / 10 : 0,
    bestDay: best[0] ?? null, worstDay: worst[0] ?? null,
  };
}

async function hotelTotals(from: string, to: string) {
  const [b] = await rows(sql`
    select coalesce(sum(amount),0)::bigint revenue, count(*)::int bookings, count(distinct business_date)::int days_with_bookings,
      count(*) filter (where reference_price is not null and amount < reference_price)::int negotiated
    from hotel_bookings where status = 'ACTIVE' and business_date between ${from} and ${to}`);
  const [d] = await rows(sql`select count(*)::int reported_days, count(*) filter (where total = 0)::int nil_days from hotel_day_reports where business_date between ${from} and ${to}`);
  const byRoom = await rows<{ room: string; revenue: number; bookings: number }>(sql`
    select r.number room, coalesce(sum(b.amount),0)::bigint revenue, count(b.id)::int bookings
    from hotel_bookings b join hotel_rooms r on r.id = b.room_id
    where b.status = 'ACTIVE' and b.business_date between ${from} and ${to}
    group by r.number, r.sort_order order by r.sort_order`);
  return {
    revenue: n(b.revenue), bookings: n(b.bookings), daysWithBookings: n(b.days_with_bookings), negotiated: n(b.negotiated),
    reportedDays: n(d.reported_days), nilDays: n(d.nil_days), avgPerBooking: n(b.bookings) ? Math.round(n(b.revenue) / n(b.bookings)) : 0,
    byRoom: byRoom.map((r) => ({ room: r.room, revenue: n(r.revenue), bookings: n(r.bookings) })),
  };
}

/** Imprest expenditure plus older expense sheets (kept separately so nothing is counted twice). */
const expenseUnion = (from: string, to: string) => sql`(
  select e.entry_date d, coalesce(c.name, 'Others') category, coalesce(e.expense_for::text, 'UNTAGGED') business, e.amount
  from imprest_entries e left join expense_categories c on c.id = e.category_id
  where e.type = 'EXPENSE' and e.cancelled_at is null and e.entry_date between ${from} and ${to}
  union all
  select h.expense_date d, h.category, h.business::text, h.amount from expense_history h where h.expense_date between ${from} and ${to}
) x`;

async function expenseTotals(from: string, to: string) {
  const byCategory = await rows<{ category: string; amount: number }>(sql`select category, sum(amount)::bigint amount from ${expenseUnion(from, to)} group by category order by 2 desc`);
  const byBusiness = await rows<{ business: string; amount: number }>(sql`select business, sum(amount)::bigint amount from ${expenseUnion(from, to)} group by business order by 2 desc`);
  return {
    total: byCategory.reduce((s, r) => s + n(r.amount), 0),
    byCategory: byCategory.map((r) => ({ category: r.category, amount: n(r.amount) })),
    byBusiness: byBusiness.map((r) => ({ business: r.business, amount: n(r.amount) })),
  };
}

async function series(from: string, to: string, grain: 'day' | 'week' | 'month') {
  const g = sql.raw(`'${grain}'`);
  const list = await rows<Row>(sql`
    with periods as (
      select distinct date_trunc(${g}, d)::date p from generate_series(${from}::date, ${to}::date, interval '1 day') d
    ),
    s as (select date_trunc(${g}, business_date)::date p, sum(system)::bigint system, sum(margin)::bigint margin, sum(transactions)::bigint tx, count(*)::int days
          from store_reports where business_date between ${from} and ${to} group by 1),
    h as (select date_trunc(${g}, business_date)::date p, sum(amount)::bigint revenue, count(*)::int bookings
          from hotel_bookings where status = 'ACTIVE' and business_date between ${from} and ${to} group by 1),
    e as (select date_trunc(${g}, d)::date p, sum(amount)::bigint amount, sum(amount) filter (where business = 'HOTEL')::bigint hotel_amount
          from ${expenseUnion(from, to)} group by 1)
    select periods.p::text period, s.system, s.margin, s.tx, s.days store_days, h.revenue, h.bookings, e.amount expenses, e.hotel_amount hotel_expenses
    from periods left join s using (p) left join h using (p) left join e using (p) order by periods.p`);
  return list.map((r) => ({
    period: r.period as string, storeSystem: n(r.system), storeMargin: n(r.margin), storeTransactions: n(r.tx), storeDays: n(r.store_days),
    hotelRevenue: n(r.revenue), hotelBookings: n(r.bookings), expenses: n(r.expenses), hotelExpenses: n(r.hotel_expenses),
  }));
}

async function attendanceTotals(from: string, to: string) {
  const [a] = await rows(sql`
    select count(*)::int days, count(*) filter (where (extract(hour from clock_in_at at time zone 'Africa/Lagos') * 60 + extract(minute from clock_in_at at time zone 'Africa/Lagos')) > 540)::int late,
      count(*) filter (where clock_out_at is null and work_date < ${lagosDate()})::int missed_out,
      count(*) filter (where clock_out_at is not null and (extract(hour from clock_out_at at time zone 'Africa/Lagos') * 60 + extract(minute from clock_out_at at time zone 'Africa/Lagos')) < 1020)::int left_early
    from attendance where work_date between ${from} and ${to}`);
  const [r] = await rows(sql`select count(*)::int reports from work_reports where work_date between ${from} and ${to}`);
  return { clockIns: n(a.days), late: n(a.late), missedClockOut: n(a.missed_out), leftEarly: n(a.left_early), workReports: n(r.reports) };
}

analyticsRouter.get('/summary', async (req, res) => {
  const { from, to, days } = resolveRange(rangeQuery.parse(req.query));
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(from, -days);
  const grain = grainFor(days);
  const [store, hotel, expenses, prevStore, prevHotel, prevExpenses, s, attendance] = await Promise.all([
    storeTotals(from, to), hotelTotals(from, to), expenseTotals(from, to),
    storeTotals(prevFrom, prevTo), hotelTotals(prevFrom, prevTo), expenseTotals(prevFrom, prevTo),
    series(from, to, grain), attendanceTotals(from, to),
  ]);
  const hotelExpenses = expenses.byBusiness.find((b) => b.business === 'HOTEL')?.amount ?? 0;
  ok(res, {
    from, to, days, grain, previous: { from: prevFrom, to: prevTo },
    store, hotel, expenses, attendance,
    hotelNet: { revenue: hotel.revenue, expenses: hotelExpenses, balance: hotel.revenue - hotelExpenses },
    compare: {
      storeSystem: prevStore.system, storeMargin: prevStore.margin, storeTransactions: prevStore.transactions,
      hotelRevenue: prevHotel.revenue, hotelBookings: prevHotel.bookings, expenses: prevExpenses.total,
    },
    series: s,
  });
});

/** What needs attention today. */
analyticsRouter.get('/today', async (_req, res) => {
  const today = lagosDate();
  const weekAgo = addDays(today, -7);
  const [store] = await rows(sql`select system, margin, transactions from store_reports where business_date = ${today}`);
  const missing = await rows<{ d: string }>(sql`
    select d::date::text d from generate_series(${weekAgo}::date, ${addDays(today, -1)}::date, interval '1 day') d
    where not exists (select 1 from store_reports s where s.business_date = d::date) order by d`);
  const [hotel] = await rows(sql`select coalesce(sum(amount),0)::bigint total, count(*)::int n from hotel_bookings where status = 'ACTIVE' and business_date = ${today}`);
  const [hotelDay] = await rows(sql`select 1 x from hotel_day_reports where business_date = ${today}`);
  const hotelMissing = await rows<{ d: string }>(sql`
    select d::date::text d from generate_series(${weekAgo}::date, ${addDays(today, -1)}::date, interval '1 day') d
    where not exists (select 1 from hotel_day_reports h where h.business_date = d::date) order by d`);
  const [renamy] = await rows(sql`
    select (select count(*)::int from rota_entries r join companies c on c.id = r.company_id where c.code = 'RENAMY' and r.duty_date = ${today}) on_duty,
      (select count(*)::int from attendance where work_date = ${today}) clocked_in,
      (select count(*)::int from attendance where work_date = ${today} and (extract(hour from clock_in_at at time zone 'Africa/Lagos') * 60 + extract(minute from clock_in_at at time zone 'Africa/Lagos')) > 540) late,
      (select count(*)::int from work_reports where work_date = ${today}) reports`);
  const [pending] = await rows(sql`select count(*)::int n from correction_requests where status = 'PENDING'`);
  const [bal] = await rows(sql`select coalesce(sum(case when type = 'EXPENSE' then -amount else amount end),0)::bigint b from imprest_entries where cancelled_at is null`);
  ok(res, {
    date: today,
    store: { submitted: !!store, system: store ? n(store.system) : null, margin: store ? n(store.margin) : null, transactions: store ? n(store.transactions) : null, missingDays: missing.map((m) => m.d) },
    hotel: { total: n(hotel.total), bookings: n(hotel.n), submitted: !!hotelDay, missingDays: hotelMissing.map((m) => m.d) },
    renamy: { onDuty: n(renamy.on_duty), clockedIn: n(renamy.clocked_in), late: n(renamy.late), reports: n(renamy.reports) },
    pendingCorrections: n(pending.n),
    imprestBalance: n(bal.b),
  });
});
