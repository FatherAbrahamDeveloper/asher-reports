import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { attendance, companies, hotelDayReports, notifications, rotaEntries, storeReports, users } from '../../db/schema.js';
import { day, notify, overseers, staffOf } from '../../core/notify.js';
import { addDays, lagosDate } from '../../core/time.js';
import { logger } from '../../core/logger.js';

/**
 * Checks every 5 minutes for things nobody has done yet and reminds the right people once.
 * Each reminder has a key per day, so a restart or a second check never sends it twice.
 * (On Render's free plan this relies on the keep-awake ping; a sleeping server sends late reminders on waking.)
 */
const lagosMinutes = () => {
  const [h, m] = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lagos' }).split(':').map(Number);
  return h * 60 + m;
};
const company = async (code: 'STORE' | 'HOTEL' | 'RENAMY') => (await db.select({ id: companies.id }).from(companies).where(eq(companies.code, code)))[0]?.id;
const onDuty = async (companyId: string, date: string) =>
  (await db.select({ userId: rotaEntries.userId, name: users.fullName }).from(rotaEntries)
    .innerJoin(users, eq(users.id, rotaEntries.userId))
    .where(and(eq(rotaEntries.companyId, companyId), eq(rotaEntries.dutyDate, date), eq(users.status, 'ACTIVE'))));

export async function runReminders(now = lagosMinutes(), today = lagosDate()) {
  // Store: the day ends at 9:00 pm. At 9:30 pm, if there is still no report, remind whoever is on duty and the overseers.
  if (now >= 21 * 60 + 30) {
    const storeId = await company('STORE');
    if (storeId) {
      const [r] = await db.select({ id: storeReports.id }).from(storeReports).where(and(eq(storeReports.companyId, storeId), eq(storeReports.businessDate, today)));
      if (!r) {
        const duty = await onDuty(storeId, today);
        const staff = duty.length ? duty.map((d) => d.userId) : await staffOf('STORE');
        const key = `store-missing-${today}`;
        await notify(staff, { kind: 'reminder', title: "Today's store report is missing", body: 'The store closed at 9:00 pm. Please submit the report now.', link: '/store', dedupeKey: key });
        await notify(await overseers(), { kind: 'alert', title: 'No store report yet', body: `Nothing has been submitted for ${day(today)}.${duty.length ? ` On duty: ${duty.map((d) => d.name).join(', ')}.` : ''}`, link: '/store', dedupeKey: key });
      }
    }
  }

  // Hotel: the day ends at midnight and can be closed the next morning. At 10:00 am, remind if yesterday is still open.
  if (now >= 10 * 60) {
    const hotelId = await company('HOTEL');
    const yesterday = addDays(today, -1);
    if (hotelId) {
      const [d] = await db.select({ id: hotelDayReports.id }).from(hotelDayReports).where(and(eq(hotelDayReports.companyId, hotelId), eq(hotelDayReports.businessDate, yesterday)));
      if (!d) {
        const key = `hotel-open-${yesterday}`;
        await notify(await staffOf('HOTEL'), { kind: 'reminder', title: "Yesterday's hotel day is still open", body: `Check the bookings for ${day(yesterday)} and close the day.`, link: '/hotel', dedupeKey: key });
        await notify(await overseers(), { kind: 'alert', title: 'Hotel report not closed', body: `${day(yesterday)} has not been closed by the hotel staff yet.`, link: '/hotel', dedupeKey: key });
      }
    }
  }

  // Renamy: at 9:30 am, tell anyone on duty who hasn't clocked in, and give the overseers one summary.
  const renamyId = await company('RENAMY');
  if (renamyId && now >= 9 * 60 + 30) {
    const duty = await onDuty(renamyId, today);
    if (duty.length) {
      const inToday = new Set((await db.select({ userId: attendance.userId }).from(attendance)
        .where(and(eq(attendance.workDate, today), inArray(attendance.userId, duty.map((d) => d.userId))))).map((a) => a.userId));
      const absent = duty.filter((d) => !inToday.has(d.userId));
      if (absent.length) {
        const key = `renamy-absent-${today}`;
        await notify(absent.map((d) => d.userId), { kind: 'reminder', title: "You haven't clocked in", body: "You're on duty today. Scan the office QR code when you arrive.", link: '/renamy', dedupeKey: key });
        await notify(await overseers(), { kind: 'alert', title: `${absent.length} of ${duty.length} not clocked in`, body: `On duty but not in yet: ${absent.map((d) => d.name).join(', ')}.`, link: '/renamy', dedupeKey: key });
      }
    }
  }
  // Renamy: at 5:30 pm, remind anyone still clocked in to send their work report and clock out.
  if (renamyId && now >= 17 * 60 + 30) {
    const open = await db.select({ userId: attendance.userId }).from(attendance).where(and(eq(attendance.workDate, today), isNull(attendance.clockOutAt)));
    await notify(open.map((o) => o.userId), { kind: 'reminder', title: 'Time to clock out', body: "Send today's work report, then scan the QR code to clock out.", link: '/renamy', dedupeKey: `renamy-out-${today}` });
  }
}

/** Keep the list short: notifications older than 120 days are removed once a day. */
async function tidy() {
  await db.delete(notifications).where(lt(notifications.createdAt, sql`now() - interval '120 days'`));
}

export function startReminders() {
  let lastTidy = '';
  const tick = async () => {
    try {
      await runReminders();
      const today = lagosDate();
      if (today !== lastTidy) { lastTidy = today; await tidy(); }
    } catch (err) {
      logger.error({ err }, 'reminders failed');
    }
  };
  setTimeout(tick, 30_000);
  return setInterval(tick, 5 * 60_000);
}
