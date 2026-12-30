import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/client.js';
import { lagosDate } from '../src/core/time.js';
import { runReminders } from '../src/modules/notifications/reminders.js';

const app = createApp();
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/v1/auth/login').send({ identifier, password })).body.data.accessToken as string;
const settle = () => new Promise((r) => setTimeout(r, 300)); // notifications go out just after the response
type N = { id: string; title: string; body: string; kind: string; readAt: string | null };
const list = async (t: string) => (await request(app).get('/api/v1/notifications').set(bearer(t))).body.data.items as N[];
const titles = async (t: string) => (await list(t)).map((n) => n.title);

let root = '', mgr = '', hotelA = '', hotelB = '', storeA = '', storeB = '';
async function make(username: string, business: string, role: string) {
  await request(app).post('/api/v1/auth/signup').send({ fullName: username, username, password: 'Pass2026xx', business, photo, consent: true });
  const u = (await request(app).get('/api/v1/users?status=PENDING').set(bearer(root))).body.data.find((x: { username: string }) => x.username === username);
  await request(app).post(`/api/v1/users/${u.id}/approve`).set(bearer(root)).send({ role, business });
  return login(username, 'Pass2026xx');
}

beforeAll(async () => {
  root = await login('root', 'RootPass2026');
  mgr = await make('n.mgr', 'STORE', 'MANAGEMENT');
  hotelA = await make('n.hotela', 'HOTEL', 'HOTEL_STAFF');
  hotelB = await make('n.hotelb', 'HOTEL', 'HOTEL_STAFF');
  storeA = await make('n.storea', 'STORE', 'STORE_STAFF');
  storeB = await make('n.storeb', 'STORE', 'STORE_STAFF');
  await settle();
});
afterAll(async () => { await pool.end(); });

describe('notifications', () => {
  it('tells new staff they were approved, and the Super Admin about sign-ups', async () => {
    expect(await titles(hotelA)).toContain('Welcome to Asher Reports');
    expect(await titles(root)).toContain('New account waiting for approval');
  });

  it('confirms bookings to the person who took them and alerts overseers about cancellations', async () => {
    const { rooms } = (await request(app).get('/api/v1/hotel/rooms').set(bearer(hotelA))).body.data;
    const added = await request(app).post('/api/v1/hotel/bookings').set(bearer(hotelA)).send({ roomId: rooms[1].id, stay: 'H3', amount: 15000 });
    const booking = added.body.data.bookings.at(-1);
    await settle();
    const mine = await list(hotelA);
    expect(mine[0]).toMatchObject({ title: 'Booking saved', kind: 'success' });
    expect(mine[0].body).toContain('₦15,000');
    expect(await titles(storeA)).not.toContain('Booking saved'); // other businesses hear nothing
    const told = (await list(mgr)).find((n) => n.title === 'New hotel booking');
    expect(told?.body).toMatch(/^n\.hotela: Room \S+, 3 hours, ₦15,000\.$/);

    await request(app).post(`/api/v1/hotel/bookings/${booking.id}/cancel`).set(bearer(root)).send({ reason: 'Guest never arrived' });
    await settle();
    expect((await list(hotelA))[0]).toMatchObject({ title: 'A booking you entered was cancelled', kind: 'alert' });
    const m = (await list(mgr)).find((n) => n.title === 'Hotel booking cancelled');
    expect(m?.body).toContain('Guest never arrived');
    expect((await list(root))[0].title).toBe('Booking cancelled'); // the person who did it gets a confirmation, not an alert
  });

  it('flags a store report that does not balance to overseers and tells colleagues it is in', async () => {
    const existing = (await request(app).get('/api/v1/store/reports/today').set(bearer(root))).body.data.report;
    if (existing) await request(app).delete(`/api/v1/store/reports/${existing.id}`).set(bearer(root)).send({ reason: 'clean up' });
    await settle();
    const r = await request(app).post('/api/v1/store/reports').set(bearer(storeA))
      .send({ pos: 1000, cash: 400, system: 1500, margin: 100, transactions: 3, snooker: null, discrepancyReason: 'Customer owes 100' });
    expect(r.status).toBe(201);
    await settle();
    expect((await list(storeA))[0].title).toBe('Store report submitted');
    expect((await list(storeB))[0].title).toBe('Store report is in');
    const alert = (await list(mgr)).find((n) => n.title.startsWith("Store report doesn't balance"));
    expect(alert?.body).toContain('₦100 short');
    expect(await titles(hotelB)).not.toContain('Store report is in');
  });

  it('counts unread, marks read, and keeps each person to their own list', async () => {
    const unread = (await request(app).get('/api/v1/notifications/unread').set(bearer(hotelA))).body.data.unread;
    expect(unread).toBeGreaterThan(0);
    const someoneElses = (await list(mgr))[0];
    await request(app).post(`/api/v1/notifications/${someoneElses.id}/read`).set(bearer(hotelA));
    expect((await list(mgr))[0].readAt).toBeNull();
    await request(app).post('/api/v1/notifications/read-all').set(bearer(hotelA));
    expect((await request(app).get('/api/v1/notifications/unread').set(bearer(hotelA))).body.data.unread).toBe(0);
  });

  it('reminds about a missing store report once, however often the check runs', async () => {
    const today = lagosDate();
    const existing = (await request(app).get('/api/v1/store/reports/today').set(bearer(root))).body.data.report;
    if (existing) await request(app).delete(`/api/v1/store/reports/${existing.id}`).set(bearer(root)).send({ reason: 'clean up' });
    await runReminders(21 * 60 + 40, today);
    await runReminders(22 * 60, today);
    const reminders = (await list(storeB)).filter((n) => n.title === "Today's store report is missing");
    expect(reminders).toHaveLength(1);
    expect((await list(mgr)).filter((n) => n.title === 'No store report yet')).toHaveLength(1);
  });
});
