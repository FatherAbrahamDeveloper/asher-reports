import { Router, type Response } from 'express';
import { z } from 'zod';
import ExcelJS from 'exceljs';
import { sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { authenticate, requirePermission } from '../../core/auth.js';
import { audit } from '../../core/audit.js';
import { rangeQuery, resolveRange } from './analytics.routes.js';

// Excel downloads for Management and Super Admin.
export const exportsRouter = Router();
exportsRouter.use(authenticate, requirePermission('reports.export'));

type Col = { header: string; key: string; width?: number; money?: boolean };
const GREEN = 'FF4A6B0C';

async function send(res: Response, filename: string, sheets: { name: string; title: string; columns: Col[]; rows: Record<string, unknown>[]; totals?: string[] }[]) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Asher Reports';
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name, { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.mergeCells(1, 1, 1, s.columns.length);
    ws.getCell(1, 1).value = s.title;
    ws.getCell(1, 1).font = { bold: true, size: 14, color: { argb: GREEN } };
    ws.getRow(2).height = 6;
    const header = ws.getRow(3);
    s.columns.forEach((c, i) => {
      header.getCell(i + 1).value = c.header;
      ws.getColumn(i + 1).width = c.width ?? 14;
      if (c.money) ws.getColumn(i + 1).numFmt = '#,##0';
    });
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREEN } };
    for (const r of s.rows) ws.addRow(s.columns.map((c) => r[c.key] ?? null));
    const last = ws.rowCount;
    if (s.totals && s.rows.length) {
      const t = ws.addRow(s.columns.map((c, i) => (i === 0 ? 'TOTAL' : null)));
      s.totals.forEach((key) => {
        const idx = s.columns.findIndex((c) => c.key === key) + 1;
        const letter = ws.getColumn(idx).letter;
        t.getCell(idx).value = { formula: `SUM(${letter}4:${letter}${last})` };
      });
      t.font = { bold: true };
    }
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: Math.max(3, last), column: s.columns.length } };
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  await wb.xlsx.write(res);
  res.end();
}

const q = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows as Record<string, unknown>[];
const num = (rows: Record<string, unknown>[], keys: string[]) => rows.map((r) => ({ ...r, ...Object.fromEntries(keys.map((k) => [k, r[k] === null ? null : Number(r[k])])) }));

const kinds = z.enum(['store', 'hotel', 'imprest', 'attendance', 'monthly']);

exportsRouter.get('/:kind', async (req, res) => {
  const kind = kinds.parse(req.params.kind);
  const { from, to } = resolveRange(rangeQuery.parse(req.query));
  const label = from === to ? from : `${from} to ${to}`;
  await audit(req, { action: 'export.downloaded', entity: 'export', entityId: kind, after: { from, to } });

  if (kind === 'store') {
    const rows = num(await q(sql`
      select s.business_date::text date, s.pos, s.cash, s.expenses, s.system, s.margin, s.transactions, s.snooker, s.shortage, s.excess,
        coalesce(s.discrepancy_reason, '') || case when s.discrepancy_reason is not null and s.notes is not null then ' / ' else '' end || coalesce(s.notes, '') notes,
        case when s.source = 'IMPORT' then 'Spreadsheet' else u.full_name end submitted_by
      from store_reports s left join users u on u.id = s.submitted_by_id
      where s.business_date between ${from} and ${to} order by s.business_date`), ['pos', 'cash', 'expenses', 'system', 'margin', 'transactions', 'snooker', 'shortage', 'excess']);
    return send(res, `Asher-Store-Reports_${from}_${to}.xlsx`, [{
      name: 'Store reports', title: `ASHER SUPERSTORES DAILY REPORTS, ${label}`, rows,
      columns: [
        { header: 'Date', key: 'date', width: 12 }, { header: 'POS', key: 'pos', money: true }, { header: 'Cash', key: 'cash', money: true },
        { header: 'Till expenses', key: 'expenses', money: true }, { header: 'System', key: 'system', money: true }, { header: 'Margin', key: 'margin', money: true },
        { header: 'Transactions', key: 'transactions' }, { header: 'Snooker', key: 'snooker', money: true }, { header: 'Shortage', key: 'shortage', money: true },
        { header: 'Excess', key: 'excess', money: true }, { header: 'Notes / reason', key: 'notes', width: 40 }, { header: 'Submitted by', key: 'submitted_by', width: 20 },
      ],
      totals: ['pos', 'cash', 'expenses', 'system', 'margin', 'transactions', 'snooker', 'shortage', 'excess'],
    }]);
  }

  if (kind === 'hotel') {
    const bookings = num(await q(sql`
      select b.business_date::text date, r.number room, coalesce(b.stay::text, '') stay, b.reference_price, b.amount, coalesce(b.note, '') note,
        case when b.status = 'CANCELLED' then 'Cancelled: ' || coalesce(b.cancel_reason, '') else '' end status,
        case when b.source = 'IMPORT' then 'Spreadsheet' else u.full_name end recorded_by
      from hotel_bookings b join hotel_rooms r on r.id = b.room_id left join users u on u.id = b.recorded_by_id
      where b.business_date between ${from} and ${to} order by b.business_date, b.created_at`), ['reference_price', 'amount']);
    const days = num(await q(sql`
      select d::date::text date, coalesce(sum(b.amount) filter (where b.status = 'ACTIVE'), 0) total, count(b.id) filter (where b.status = 'ACTIVE') bookings
      from generate_series(${from}::date, ${to}::date, interval '1 day') d left join hotel_bookings b on b.business_date = d::date
      group by d order by d`), ['total', 'bookings']);
    return send(res, `Asher-Suites-Reports_${from}_${to}.xlsx`, [
      { name: 'Daily totals', title: `ASHER SUITES DAILY TOTALS, ${label}`, rows: days, columns: [{ header: 'Date', key: 'date', width: 12 }, { header: 'Bookings', key: 'bookings' }, { header: 'Total', key: 'total', money: true }], totals: ['bookings', 'total'] },
      {
        name: 'Bookings', title: `ASHER SUITES BOOKINGS, ${label}`, rows: bookings,
        columns: [
          { header: 'Date', key: 'date', width: 12 }, { header: 'Room', key: 'room', width: 10 }, { header: 'Stay', key: 'stay', width: 10 },
          { header: 'Standard price', key: 'reference_price', money: true }, { header: 'Amount paid', key: 'amount', money: true },
          { header: 'Note', key: 'note', width: 30 }, { header: 'Status', key: 'status', width: 24 }, { header: 'Recorded by', key: 'recorded_by', width: 20 },
        ],
      },
    ]);
  }

  if (kind === 'imprest') {
    const rows = num(await q(sql`
      select e.entry_date::text date, e.receipt_no, e.description, coalesce(c.name, '') category,
        case e.expense_for when 'STORE' then 'Store' when 'HOTEL' then 'Hotel' when 'GENERAL' then 'Renamy/General' else '' end business,
        case when e.type <> 'EXPENSE' then e.amount end received, case when e.type = 'EXPENSE' then e.amount end spent,
        case when e.cancelled_at is not null then 'Cancelled: ' || coalesce(e.cancel_reason, '') else '' end status
      from imprest_entries e left join expense_categories c on c.id = e.category_id
      where e.entry_date between ${from} and ${to} order by e.entry_date, e.created_at`), ['received', 'spent']);
    return send(res, `Imprest-Book_${from}_${to}.xlsx`, [{
      name: 'Imprest', title: `RENAMY IMPREST ACCOUNT, ${label}`, rows,
      columns: [
        { header: 'Date', key: 'date', width: 12 }, { header: 'Receipt no', key: 'receipt_no', width: 13 }, { header: 'Description', key: 'description', width: 32 },
        { header: 'Category', key: 'category', width: 18 }, { header: 'For', key: 'business', width: 15 }, { header: 'Received', key: 'received', money: true },
        { header: 'Spent', key: 'spent', money: true }, { header: 'Status', key: 'status', width: 24 },
      ],
      totals: ['received', 'spent'],
    }]);
  }

  if (kind === 'attendance') {
    const rows = await q(sql`
      select a.work_date::text date, u.full_name staff,
        to_char(a.clock_in_at at time zone 'Africa/Lagos', 'HH24:MI') clock_in, coalesce(to_char(a.clock_out_at at time zone 'Africa/Lagos', 'HH24:MI'), '') clock_out,
        case when to_char(a.clock_in_at at time zone 'Africa/Lagos', 'HH24:MI') > '09:00' then 'Late' else '' end late,
        case when a.clock_out_at is null then 'Missed clock-out' when to_char(a.clock_out_at at time zone 'Africa/Lagos', 'HH24:MI') < '17:00' then 'Left early' else '' end out_status,
        case when exists (select 1 from work_reports w where w.user_id = a.user_id and w.work_date = a.work_date) then 'Yes' else 'No' end report,
        coalesce(a.adjustment_note, '') note
      from attendance a join users u on u.id = a.user_id where a.work_date between ${from} and ${to} order by a.work_date, u.full_name`);
    return send(res, `Renamy-Attendance_${from}_${to}.xlsx`, [{
      name: 'Attendance', title: `RENAMY ATTENDANCE, ${label}`, rows,
      columns: [
        { header: 'Date', key: 'date', width: 12 }, { header: 'Staff', key: 'staff', width: 24 }, { header: 'In', key: 'clock_in', width: 8 },
        { header: 'Out', key: 'clock_out', width: 8 }, { header: 'Late', key: 'late', width: 8 }, { header: 'Out status', key: 'out_status', width: 18 },
        { header: 'Work report', key: 'report', width: 12 }, { header: 'Note', key: 'note', width: 30 },
      ],
    }]);
  }

  // Monthly summary across the businesses, each in its own columns.
  const rows = num(await q(sql`
    with m as (select distinct date_trunc('month', d)::date p from generate_series(${from}::date, ${to}::date, interval '1 day') d),
    s as (select date_trunc('month', business_date)::date p, sum(system) system, sum(margin) margin, sum(transactions) tx from store_reports where business_date between ${from} and ${to} group by 1),
    h as (select date_trunc('month', business_date)::date p, sum(amount) revenue, count(*) bookings from hotel_bookings where status = 'ACTIVE' and business_date between ${from} and ${to} group by 1),
    e as (select date_trunc('month', d)::date p, sum(amount) filter (where business = 'HOTEL') hotel_exp, sum(amount) all_exp from (
      select e.entry_date d, coalesce(e.expense_for::text, 'UNTAGGED') business, e.amount from imprest_entries e where e.type = 'EXPENSE' and e.cancelled_at is null and e.entry_date between ${from} and ${to}
      union all select expense_date, business::text, amount from expense_history where expense_date between ${from} and ${to}) x group by 1)
    select to_char(m.p, 'Mon YYYY') as month_label, s.system, s.margin, s.tx, h.revenue, h.bookings, e.hotel_exp, h.revenue - coalesce(e.hotel_exp, 0) hotel_balance, e.all_exp
    from m left join s using (p) left join h using (p) left join e using (p) order by m.p`), ['system', 'margin', 'tx', 'revenue', 'bookings', 'hotel_exp', 'hotel_balance', 'all_exp']);
  return send(res, `Monthly-Summary_${from}_${to}.xlsx`, [{
    name: 'Monthly summary', title: `MONTHLY SUMMARY, ${label}`, rows,
    columns: [
      { header: 'Month', key: 'month_label', width: 12 }, { header: 'Store sales (System)', key: 'system', money: true, width: 18 }, { header: 'Store margin', key: 'margin', money: true },
      { header: 'Store transactions', key: 'tx', width: 16 }, { header: 'Hotel revenue', key: 'revenue', money: true }, { header: 'Hotel bookings', key: 'bookings' },
      { header: 'Hotel expenses', key: 'hotel_exp', money: true }, { header: 'Hotel balance', key: 'hotel_balance', money: true }, { header: 'All expenses', key: 'all_exp', money: true },
    ],
    totals: ['system', 'margin', 'tx', 'revenue', 'bookings', 'hotel_exp', 'hotel_balance', 'all_exp'],
  }]);
});
