import { desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { attendance, correctionRequests, hotelRooms, users } from '../../db/schema.js';
import { clock, day, naira, notify, overseers, staffOf, superAdmins } from '../../core/notify.js';

/**
 * Turns an activity-log entry into notifications. Every important action already writes to the
 * activity log, so notifications cover exactly the same events, with the same permissions:
 *  - the person who acted gets a confirmation,
 *  - anyone the action affects is told (e.g. whose booking was cancelled),
 *  - Super Admin and Management hear about major events in all businesses.
 * Renamy work reports stay private: only the fact that someone clocked in late or left early is shared.
 */

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Entry = { action: string; entityId?: string | null; before?: unknown; after?: unknown; actorId: string | null };
type Ctx = { e: Entry; a: Obj; b: Obj; actorId: string | null; name: string };

const STAY: Record<string, string> = { H2: '2 hours', H3: '3 hours', H6: '6 hours', NIGHT: 'night' };
const stay = (s?: string) => STAY[s ?? ''] ?? s ?? '';
const roomNo = async (roomId?: string) => {
  if (!roomId) return '';
  const [r] = await db.select({ n: hotelRooms.number }).from(hotelRooms).where(eq(hotelRooms.id, roomId));
  return r?.n ?? '';
};

const RULES: Record<string, (c: Ctx) => Promise<void>> = {
  // ---------- Store ----------
  'store.report_submitted': async ({ a, actorId, name }) => {
    const diff = (a.pos ?? 0) + (a.cash ?? 0) + (a.expenses ?? 0) - (a.system ?? 0);
    const when = day(a.businessDate);
    await notify([actorId], { kind: 'success', title: 'Store report submitted', body: `${when}: System ${naira(a.system)}, ${a.transactions ?? 0} transactions.`, link: '/store' });
    await notify(await staffOf('STORE', actorId), { title: 'Store report is in', body: `${name} submitted the report for ${when}.`, link: '/store' });
    await notify(await overseers(actorId), diff === 0
      ? { title: `Store report for ${when}`, body: `${name}: System ${naira(a.system)}, POS ${naira(a.pos)}, cash ${naira(a.cash)}.`, link: '/store' }
      : { kind: 'alert', title: `Store report doesn't balance (${when})`, body: `${naira(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}. ${name} gave the reason: ${a.discrepancyReason ?? 'none'}.`, link: '/store' });
  },
  'store.correction_requested': async ({ a, actorId, name }) => {
    await notify([actorId], { title: 'Correction request sent', body: 'Management will allow or refuse it. You will be notified here.', link: '/store' });
    await notify(await overseers(actorId), { kind: 'alert', title: 'Store correction requested', body: `${name} wants to correct a submitted report. Reason: ${a.reason}`, link: '/store' });
  },
  'store.correction_allowed': (c) => correctionDecided(c, true),
  'store.correction_declined': (c) => correctionDecided(c, false),
  'store.report_corrected': async ({ a, b, actorId, name }) => {
    const when = day(b.businessDate);
    await notify([actorId], { kind: 'success', title: 'Store report updated', body: `${when}: System ${naira(a.system)}.`, link: '/store' });
    if (b.submittedById !== actorId) await notify([b.submittedById], { title: 'Your store report was edited', body: `${name} edited your report for ${when}. Reason: ${a.reason ?? '—'}`, link: '/store' });
    await notify(await overseers(actorId), { kind: 'alert', title: `Store report edited (${when})`, body: `By ${name}. System ${naira(b.system)} → ${naira(a.system)}. Reason: ${a.reason ?? '—'}`, link: '/store' });
  },
  'store.report_deleted': async ({ a, b, actorId, name }) => {
    const r = b.report ?? {};
    const note = { kind: 'alert' as const, title: `Store report deleted (${day(r.businessDate)})`, body: `By ${name}. It showed System ${naira(r.system)}. Reason: ${a.reason}`, link: '/store' };
    await notify([...(await overseers(actorId)), r.submittedById !== actorId ? r.submittedById : null], note);
  },

  // ---------- Hotel ----------
  'hotel.booking_added': async ({ a, actorId, name }) => {
    await notify([actorId], { kind: 'success', title: 'Booking saved', body: `Room ${a.room}, ${stay(a.stay)}, ${naira(a.amount)} on ${day(a.date)}.`, link: '/hotel' });
    const discounted = !!a.referencePrice && a.amount < a.referencePrice;
    await notify(await overseers(actorId), discounted
      ? { kind: 'alert', title: 'Discounted hotel booking', body: `${name}: Room ${a.room}, ${stay(a.stay)} for ${naira(a.amount)} (standard ${naira(a.referencePrice)}). Note: ${a.note || '—'}`, link: '/hotel' }
      : { title: 'New hotel booking', body: `${name}: Room ${a.room}, ${stay(a.stay)}, ${naira(a.amount)}.`, link: '/hotel' });
  },
  'hotel.booking_changed': async ({ a, b, actorId, name }) => {
    const room = await roomNo(a.roomId ?? b.roomId);
    await notify([actorId], { kind: 'success', title: 'Booking updated', body: `Room ${room}, ${stay(a.stay ?? b.stay)}, ${naira(a.amount ?? b.amount)}.`, link: '/hotel' });
    if (b.recordedById !== actorId) await notify([b.recordedById], { title: 'A booking you entered was changed', body: `${name} changed Room ${room} on ${day(b.businessDate)}.`, link: '/hotel' });
    if (a.amount !== undefined && a.amount !== b.amount) {
      await notify(await overseers(actorId), { kind: 'alert', title: 'Hotel booking amount changed', body: `${name}: Room ${room} on ${day(b.businessDate)}, ${naira(b.amount)} → ${naira(a.amount)}.`, link: '/hotel' });
    }
  },
  'hotel.booking_cancelled': async ({ a, b, actorId, name }) => {
    const room = await roomNo(b.roomId);
    await notify([actorId], { title: 'Booking cancelled', body: `Room ${room}, ${naira(b.amount)} on ${day(b.businessDate)}.`, link: '/hotel' });
    if (b.recordedById !== actorId) await notify([b.recordedById], { kind: 'alert', title: 'A booking you entered was cancelled', body: `${name} cancelled Room ${room} on ${day(b.businessDate)}. Reason: ${a.reason}`, link: '/hotel' });
    await notify(await overseers(actorId), { kind: 'alert', title: 'Hotel booking cancelled', body: `${name}: Room ${room}, ${naira(b.amount)} on ${day(b.businessDate)}. Reason: ${a.reason}`, link: '/hotel' });
  },
  'hotel.day_submitted': async ({ e, a, actorId, name }) => {
    const body = `${day(e.entityId!)}: ${a.count} booking${a.count === 1 ? '' : 's'}, ${naira(a.total)}.`;
    await notify([actorId], { kind: 'success', title: 'Hotel day closed', body, link: '/hotel' });
    await notify(await staffOf('HOTEL', actorId), { title: 'Hotel day closed', body: `${name} closed ${body}`, link: '/hotel' });
    await notify(await overseers(actorId), { title: `Hotel report for ${day(e.entityId!)}`, body: `${name}: ${a.count} booking${a.count === 1 ? '' : 's'}, ${naira(a.total)}.`, link: '/hotel' });
  },
  'hotel.rate_changed': async ({ a, actorId, name }) => {
    await notify([...(await overseers(actorId)), ...(await staffOf('HOTEL'))], { title: 'Hotel prices changed', body: `${name}: ${a.roomType} ${stay(a.stay)} is now ${naira(a.price)} from ${day(a.from)}.`, link: '/hotel' });
  },

  // ---------- Renamy ----------
  'renamy.clock_in': async ({ a, actorId, name }) => {
    const at = clock(new Date());
    await notify([actorId], a.late
      ? { kind: 'alert', title: `Clocked in at ${at}`, body: `That is ${a.lateMinutes} minute${a.lateMinutes === 1 ? '' : 's'} after 9:00, so today is marked late.`, link: '/renamy' }
      : { kind: 'success', title: `Clocked in at ${at}`, body: 'Have a good day. Remember your work report before you clock out.', link: '/renamy' });
    await notify(await overseers(actorId), a.late
      ? { kind: 'alert', title: `${name} clocked in late`, body: `At ${at}, ${a.lateMinutes} minute${a.lateMinutes === 1 ? '' : 's'} after 9:00.`, link: '/renamy' }
      : { title: `${name} clocked in`, body: `At ${at}, on time.`, link: '/renamy' });
  },
  'renamy.clock_out': async ({ a, actorId, name }) => {
    const at = clock(new Date());
    await notify([actorId], { kind: 'success', title: `Clocked out at ${at}`, body: a.leftEarly ? 'This is before 5:00 pm, so it is marked as leaving early.' : 'Your day is complete. See you tomorrow.', link: '/renamy' });
    await notify(await overseers(actorId), a.leftEarly
      ? { kind: 'alert', title: `${name} left early`, body: `Clocked out at ${at}, before 5:00 pm.`, link: '/renamy' }
      : { title: `${name} clocked out`, body: `At ${at}.`, link: '/renamy' });
  },
  'renamy.report_saved': async ({ actorId }) => {
    await notify([actorId], { kind: 'success', title: 'Work report saved', body: 'You can still edit it until midnight.', link: '/renamy', dedupeKey: `work-report-${new Date().toISOString().slice(0, 10)}` });
  },
  'renamy.attendance_adjusted': async ({ e, a, name }) => {
    const [row] = await db.select({ userId: attendance.userId, workDate: attendance.workDate }).from(attendance).where(eq(attendance.id, e.entityId!));
    if (row) await notify([row.userId], { title: 'Your attendance was updated', body: `${name} set your clock-out for ${day(row.workDate)} to ${clock(a.clockOutAt)}.`, link: '/renamy' });
  },
  'renamy.clock_code_replaced': async ({ actorId, name }) => {
    await notify(await overseers(actorId), { kind: 'alert', title: 'Office QR code replaced', body: `${name} replaced the clock-in code. Print and put up the new one; the old code no longer works.`, link: '/renamy' });
  },

  // ---------- Imprest ----------
  'imprest.entry_added': async ({ a, actorId, name }) => {
    const what = a.type === 'EXPENSE' ? `${a.description}, ${naira(a.amount)}` : `${naira(a.amount)} received`;
    await notify([actorId], { kind: 'success', title: `Receipt ${a.receiptNo} saved`, body: what, link: '/imprest' });
    await notify(await overseers(actorId), { title: 'Imprest entry', body: `${name}: ${what} (${a.receiptNo}).`, link: '/imprest' });
  },
  'imprest.entry_cancelled': async ({ a, b, actorId, name }) => {
    await notify(await overseers(actorId), { kind: 'alert', title: `Imprest entry cancelled (${b.receiptNo})`, body: `${name}: ${b.description}, ${naira(b.amount)}. Reason: ${a.reason}`, link: '/imprest' });
  },

  // ---------- Accounts and security ----------
  'user.signup': async ({ a }) => {
    const biz = { STORE: 'Asher Superstores', HOTEL: 'Asher Hotel and Suites', RENAMY: 'Renamy' }[a.requestedBusiness as string] ?? 'a business';
    await notify(await superAdmins(), { kind: 'alert', title: 'New account waiting for approval', body: `${a.fullName} signed up for ${biz}.`, link: '/accounts' });
  },
  'user.approved': async ({ e }) => {
    await notify([e.entityId], { kind: 'success', title: 'Welcome to Asher Reports', body: 'Your account has been approved.', link: '/' });
  },
  'user.role_changed': async ({ e, actorId, name }) => {
    await notify([e.entityId], { title: 'Your access has changed', body: `${name} updated your role. Some menus may look different.`, link: '/' });
    await notify(await superAdmins(actorId), { title: 'Role changed', body: `${name} changed a staff member's role. See the activity log.`, link: '/activity' });
  },
  'rota.set': async ({ e, a }) => {
    const shift = a.shift === 'MORNING' ? ' (morning)' : a.shift === 'AFTERNOON' ? ' (afternoon)' : '';
    await notify([e.entityId], { kind: 'reminder', title: 'Duty calendar updated', body: a.shift ? `You are on duty ${day(a.date)}${shift}.` : `You are no longer on duty ${day(a.date)}.`, link: '/' });
  },
  'rota.pattern': async ({ e, a }) => {
    const month = new Date(`${a.month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    await notify([e.entityId], { kind: 'reminder', title: 'Duty days set', body: `Your duty days for ${month} are on the calendar.`, link: '/' });
  },
  'auth.refresh_reuse': async ({ name }) => {
    await notify(await superAdmins(), { kind: 'alert', title: 'Possible stolen sign-in', body: `A sign-in for ${name} was reused. All their sessions were ended; they must sign in again.`, link: '/activity' });
  },
  'auth.login_failed': async ({ a, name }) => {
    if (a.fails >= 5) await notify(await superAdmins(), { kind: 'alert', title: 'Account locked', body: `${name}'s account was locked for 15 minutes after 5 wrong passwords.`, link: '/activity' });
  },
};

async function correctionDecided({ e, a, name }: Ctx, allowed: boolean) {
  const [c] = await db.select({ by: correctionRequests.requestedById }).from(correctionRequests)
    .where(eq(correctionRequests.entityId, e.entityId!)).orderBy(desc(correctionRequests.decidedAt)).limit(1);
  if (!c) return;
  await notify([c.by], allowed
    ? { kind: 'success', title: 'Correction allowed', body: `${name} allowed your correction. Open the report and edit it now.`, link: '/store' }
    : { kind: 'alert', title: 'Correction refused', body: `${name} refused your correction.${a.note ? ` Note: ${a.note}` : ''}`, link: '/store' });
}

/** Events that should notify even though the request itself failed (wrong password, stolen sign-in). */
export const NOTIFY_ON_ERROR = new Set(['auth.login_failed', 'auth.refresh_reuse']);

export async function dispatch(e: Entry) {
  const rule = RULES[e.action];
  if (!rule) return;
  const [u] = e.actorId ? await db.select({ name: users.fullName }).from(users).where(eq(users.id, e.actorId)) : [];
  await rule({ e, a: (e.after ?? {}) as Obj, b: (e.before ?? {}) as Obj, actorId: e.actorId, name: u?.name ?? 'Someone' });
}

