import { Router } from 'express';
import { z } from 'zod';
import { and, count, desc, eq, isNull, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { notifications, pushSubscriptions } from '../../db/schema.js';
import { authenticate } from '../../core/auth.js';
import { ok } from '../../core/http.js';
import { notify, pushEnabled } from '../../core/notify.js';
import { env } from '../../config/env.js';

// Everyone signed in has their own notifications. Nobody can read anyone else's.
export const notificationsRouter = Router();
notificationsRouter.use(authenticate);

notificationsRouter.get('/', async (req, res) => {
  const { before } = z.object({ before: z.string().datetime().optional() }).parse(req.query);
  const me = req.user!.id;
  const rows = await db.select().from(notifications)
    .where(and(eq(notifications.userId, me), before ? lt(notifications.createdAt, new Date(before)) : undefined))
    .orderBy(desc(notifications.createdAt)).limit(31);
  const more = rows.length > 30;
  const page = rows.slice(0, 30).map(({ dedupeKey: _d, userId: _u, ...n }) => n);
  ok(res, { items: page, next: more ? page[page.length - 1].createdAt : null });
});

notificationsRouter.get('/unread', async (req, res) => {
  const [r] = await db.select({ n: count() }).from(notifications).where(and(eq(notifications.userId, req.user!.id), isNull(notifications.readAt)));
  ok(res, { unread: r.n });
});

notificationsRouter.post('/:id/read', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.id, id), eq(notifications.userId, req.user!.id), isNull(notifications.readAt)));
  ok(res, { read: true });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await db.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.userId, req.user!.id), isNull(notifications.readAt)));
  ok(res, { read: true });
});

// ---------- Phone alerts ----------
notificationsRouter.get('/push/key', (_req, res) => ok(res, { enabled: pushEnabled, publicKey: pushEnabled ? env.VAPID_PUBLIC_KEY : null }));

const sub = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) });
notificationsRouter.post('/push/subscribe', async (req, res) => {
  const s = sub.parse(req.body);
  const values = { userId: req.user!.id, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, userAgent: req.get('user-agent')?.slice(0, 300) ?? null };
  // A phone moves to whoever signed in on it last.
  await db.insert(pushSubscriptions).values(values).onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
  ok(res, { subscribed: true });
});

notificationsRouter.post('/push/unsubscribe', async (req, res) => {
  const { endpoint } = z.object({ endpoint: z.string().url().max(1000) }).parse(req.body);
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, req.user!.id)));
  ok(res, { subscribed: false });
});

notificationsRouter.post('/push/test', async (req, res) => {
  await notify([req.user!.id], { kind: 'success', title: 'Alerts are working', body: 'This phone will now show Asher Reports notifications.', link: '/notifications' });
  ok(res, { sent: true });
});
