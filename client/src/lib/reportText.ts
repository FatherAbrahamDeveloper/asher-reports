// Builds the report exactly as it is sent on WhatsApp today.
const DAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTHS_LONG = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

const ordinal = (d: number) => {
  const s = d % 100 >= 11 && d % 100 <= 13 ? 'TH' : ['TH', 'ST', 'ND', 'RD'][d % 10] ?? 'TH';
  return `${d}${s}`;
};

/** "SUNDAY DEC 20TH 2026" (store) or "SUNDAY DECEMBER 20TH 2026" (hotel). */
export function reportDate(iso: string, month: 'short' | 'long' = 'short') {
  const [y, m, d] = iso.split('-').map(Number);
  const weekday = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${(month === 'short' ? MONTHS_SHORT : MONTHS_LONG)[m - 1]} ${ordinal(d)} ${y}`;
}

export type StoreReport = {
  id: string; businessDate: string; pos: number; cash: number; system: number; margin: number | null; transactions: number | null;
  snooker: number | null; expenses: number | null; shortage: number | null; excess: number | null; notes: string | null;
  discrepancyReason: string | null; status: 'SUBMITTED' | 'CORRECTION_ALLOWED'; version: number; submittedAt: string; updatedAt: string;
  source: 'APP' | 'IMPORT'; submittedById: string | null; submittedByName: string | null;
};

export function storeReportText(r: StoreReport) {
  const lines = [
    `ASHER STORES REPORT FOR ${reportDate(r.businessDate, 'short')}`,
    '',
    `POS: ${r.pos}`,
    `CASH: ${r.cash}`,
    `SYSTEM: ${r.system}`,
    `MARGIN: ${r.margin ?? '--'}`,
    `NO OF TRANSACTIONS: ${r.transactions ?? '--'}`,
    '',
    `SNOOKER: ${r.snooker ?? '--'}`,
  ];
  // Rare extras, only shown when used
  const extra: string[] = [];
  if (r.expenses) extra.push(`EXPENSES: ${r.expenses}`);
  if (r.shortage) extra.push(`SHORTAGE: ${r.shortage}`);
  if (r.excess) extra.push(`EXCESS: ${r.excess}`);
  if (r.discrepancyReason) extra.push(`REASON: ${r.discrepancyReason}`);
  if (r.notes) extra.push(`NOTE: ${r.notes}`);
  if (extra.length) lines.push('', ...extra);
  return lines.join('\n');
}

// ---------- Hotel ----------
export type HotelBooking = {
  id: string; businessDate: string; roomId: string; roomNumber: string; roomType: 'STANDARD' | 'SUITE'; stay: Stay | null;
  referencePrice: number | null; amount: number; note: string | null; status: 'ACTIVE' | 'CANCELLED'; cancelReason: string | null;
  addedAfterSubmit: boolean; recordedById: string | null; recordedByName: string | null; createdAt: string; canSelfEdit: boolean; source: 'APP' | 'IMPORT';
};
export type Stay = 'H2' | 'H3' | 'H6' | 'NIGHT';
export const STAY_LABEL: Record<Stay, string> = { H2: '2 hours', H3: '3 hours', H6: 'Half day (6 hrs)', NIGHT: 'Full night' };

export function hotelReportText(date: string, bookings: HotelBooking[]) {
  const paid = bookings.filter((b) => b.status === 'ACTIVE');
  const total = paid.reduce((s, b) => s + b.amount, 0);
  const lines = [`ASHER SUITES REPORT FOR ${reportDate(date, 'long')}`, ''];
  if (paid.length) paid.forEach((b) => lines.push(`Room ${b.roomNumber}: ${b.amount}`));
  else lines.push('NIL');
  lines.push('', `TOTAL: ${total}`);
  return lines.join('\n');
}

// ---------- Imprest ----------
const dayMonth = (iso: string) => {
  const [, m, d] = iso.split('-').map(Number);
  return { month: MONTHS_LONG[m - 1], day: ordinal(d) };
};
/** "DECEMBER 19TH - 21ST 2026", "NOVEMBER 30TH - DECEMBER 2ND 2026" or "DECEMBER 19TH 2026". */
export function rangeLabel(from: string, to: string) {
  const a = dayMonth(from), b = dayMonth(to);
  if (from === to) return `${a.month} ${a.day} ${from.slice(0, 4)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${a.month} ${a.day} - ${b.day} ${to.slice(0, 4)}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${a.month} ${a.day} - ${b.month} ${b.day} ${to.slice(0, 4)}`;
  return `${a.month} ${a.day} ${from.slice(0, 4)} - ${b.month} ${b.day} ${to.slice(0, 4)}`;
}
export function expenditureText(from: string, to: string, expenses: { description: string; amount: number }[], total: number, balance: number) {
  const lines = [`EXPENDITURE FOR ${rangeLabel(from, to)} = ${total}`, ''];
  if (expenses.length) expenses.forEach((e) => lines.push(`${e.description} = ${e.amount}`));
  else lines.push('NIL');
  lines.push('', `CURRENT BALANCE: ${balance.toLocaleString('en-NG')}`);
  return lines.join('\n');
}
