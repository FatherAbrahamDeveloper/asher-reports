import * as webpush from 'web-push';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../db/client.js';
import { companies, notifications, pushSubscriptions, users } from '../db/schema.js';
import { env } from '../config/env.js';
import { logger } from './logger.js';
import type { Business, Role } from './permissions.js';

export type Kind = 'info' | 'success' | 'alert' | 'reminder';
export type Note = { kind?: Kind; title: string; body?: string; link?: string; dedupeKey?: string };

export const pushEnabled = !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
if (pushEnabled) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);

/** Save a notification for each person and send it to their phones. Never throws: a failed alert must not break the action. */
export async function notify(userIds: (string | null | undefined)[], note: Note) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  try {
    const rows = await db.insert(notifications)
      .values(ids.map((userId) => ({ userId, kind: note.kind ?? 'info', title: note.title, body: note.body ?? null, link: note.link ?? null, dedupeKey: note.dedupeKey ?? null })))
      .onConflictDoNothing()
      .returning({ userId: notifications.userId, id: notifications.id });
    if (pushEnabled && rows.length) await push(rows.map((r) => r.userId), note);
  } catch (err) {
    logger.error({ err, title: note.title }, 'notification failed');
  }
}

async function push(userIds: string[], note: Note) {
  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));
  const payload = JSON.stringify({ title: note.title, body: note.body ?? '', url: note.link ?? '/notifications', tag: note.dedupeKey });
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 60 * 60 * 12, urgency: note.kind === 'alert' ? 'high' : 'normal' });
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      // 404/410: the phone uninstalled the app or turned alerts off. Forget it.
      if (code === 404 || code === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
      else logger.warn({ code }, 'push send failed');
    }
  }));
}

// ---------- Who gets what ----------

type Audience = { roles?: Role[]; business?: Business; except?: string | null };

/** Active people matching roles and/or business. */
export async function people({ roles, business, except }: Audience): Promise<string[]> {
  const where = [eq(users.status, 'ACTIVE')];
  if (roles) where.push(inArray(users.role, roles));
  if (except) where.push(ne(users.id, except));
  const q = db.select({ id: users.id }).from(users).leftJoin(companies, eq(companies.id, users.companyId));
  const rows = await q.where(business ? and(...where, eq(companies.code, business)) : and(...where));
  return rows.map((r) => r.id);
}

/** Super Admin and Management: the people who oversee all businesses. */
export const overseers = (except?: string | null) => people({ roles: ['SUPER_ADMIN', 'MANAGEMENT'], except });
export const superAdmins = (except?: string | null) => people({ roles: ['SUPER_ADMIN'], except });
const STAFF_ROLE: Record<Business, Role> = { STORE: 'STORE_STAFF', HOTEL: 'HOTEL_STAFF', RENAMY: 'RENAMY_STAFF' };
export const staffOf = (business: Business, except?: string | null) => people({ roles: [STAFF_ROLE[business]], business, except });

export const naira = (n: number | null | undefined) => `₦${Math.round(n ?? 0).toLocaleString('en-NG')}`;
export const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const clock = (d: Date | string) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' });
