import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/client.js';
import { addDays, lagosDate } from '../src/core/time.js';
import { lagosMinutes, RESUME_MINUTES } from '../src/modules/renamy/renamy.routes.js';

const app = createApp();
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/v1/auth/login').send({ identifier, password })).body.data.accessToken as string;
let root = '', mgr = '', hotel1 = '', hotel2 = '', store = '', ren1 = '', ren2 = '';
const ids: Record<string, string> = {};
async function make(username: string, business: string, role: string) {
  await request(app).post('/api/v1/auth/signup').send({ fullName: username, username, password: 'Pass2026xx', business, photo, consent: true });
  const u = (await request(app).get('/api/v1/users?status=PENDING').set(bearer(root))).body.data.find((x: { username: string }) => x.username === username);
  ids[username] = u.id;
  await request(app).post(`/api/v1/users/${u.id}/approve`).set(bearer(root)).send({ role, business });
  return login(username, 'Pass2026xx');
}
beforeAll(async () => {
  root = await login('root', 'RootPass2026');
  mgr = await make('m.mgr', 'STORE', 'MANAGEMENT');
  hotel1 = await make('h.one', 'HOTEL', 'HOTEL_STAFF');
  hotel2 = await make('h.two', 'HOTEL', 'HOTEL_STAFF');
  store = await make('s.one', 'STORE', 'STORE_STAFF');
  ren1 = await make('r.one', 'RENAMY', 'RENAMY_STAFF');
  ren2 = await make('r.two', 'RENAMY', 'RENAMY_STAFF');
});
afterAll(async () => { await pool.end(); });

describe('store: same-day self edit and delete', () => {
  it('lets the submitter fix today, then only Super Admin can delete', async () => {
    const existing = (await request(app).get('/api/v1/store/reports/today').set(bearer(root))).body.data.report;
    if (existing) await request(app).delete(`/api/v1/store/reports/${existing.id}`).set(bearer(root)).send({ reason: 'clean up' });
    const r = await request(app).post('/api/v1/store/reports').set(bearer(store)).send({ pos: 100, cash: 0, system: 100, margin: 10, transactions: 1, snooker: null });
    const id = r.body.data.report.id;
    const fix = await request(app).put(`/api/v1/store/reports/${id}`).set(bearer(store)).send({ pos: 100, cash: 0, system: 100, margin: 12, transactions: 1, snooker: null, changeReason: 'margin typo' });
    expect(fix.status).toBe(200);
    expect((await request(app).delete(`/api/v1/store/reports/${id}`).set(bearer(mgr)).send({ reason: 'test entry' })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/store/reports/${id}`).set(bearer(root)).send({ reason: 'test entry' })).status).toBe(200);
    expect((await request(app).get('/api/v1/store/reports/today').set(bearer(store))).body.data.report).toBeNull();
  });
});

describe('hotel', () => {
  it('records several bookings per room, totals paid ones, and shows the reference price', async () => {
    const { rooms, rates } = (await request(app).get('/api/v1/hotel/rooms').set(bearer(hotel1))).body.data;
    expect(rooms.map((r: { number: string }) => r.number)).toEqual(['301', '302', '303', '304', '306']);
    expect(rates.find((r: { roomType: string; stay: string }) => r.roomType === 'SUITE' && r.stay === 'NIGHT').price).toBe(40000);
    const r303 = rooms.find((r: { number: string }) => r.number === '303').id;
    const r306 = rooms.find((r: { number: string }) => r.number === '306').id;
    await request(app).post('/api/v1/hotel/bookings').set(bearer(hotel1)).send({ roomId: r303, stay: 'H6', amount: 20000 });
    await request(app).post('/api/v1/hotel/bookings').set(bearer(hotel1)).send({ roomId: r303, stay: 'NIGHT', amount: 30000 });
    const neg = await request(app).post('/api/v1/hotel/bookings').set(bearer(hotel2)).send({ roomId: r306, stay: 'H2', amount: 10000, note: 'Regular guest discount' });
    expect(neg.status).toBe(201);
    expect(neg.body.data.total).toBe(60000);
    const b306 = neg.body.data.bookings.find((b: { roomNumber: string }) => b.roomNumber === '306');
    expect(b306.referencePrice).toBe(15000);
    // a colleague can't change someone else's booking
    expect((await request(app).post(`/api/v1/hotel/bookings/${b306.id}/cancel`).set(bearer(hotel1)).send({ reason: 'x wrong' })).status).toBe(403);
    const c = await request(app).post(`/api/v1/hotel/bookings/${b306.id}/cancel`).set(bearer(hotel2)).send({ reason: 'Guest left' });
    expect(c.body.data.total).toBe(50000);
    expect((await request(app).get('/api/v1/hotel/negotiated').set(bearer(mgr))).body.data.bookings).toHaveLength(0);
  });

  it('submits the day once; late bookings still count', async () => {
    const today = lagosDate();
    expect((await request(app).post(`/api/v1/hotel/days/${today}/submit`).set(bearer(hotel1))).status).toBe(201);
    expect((await request(app).post(`/api/v1/hotel/days/${today}/submit`).set(bearer(hotel2))).status).toBe(409);
    const { rooms } = (await request(app).get('/api/v1/hotel/rooms').set(bearer(hotel1))).body.data;
    const late = await request(app).post('/api/v1/hotel/bookings').set(bearer(hotel2)).send({ roomId: rooms[0].id, stay: 'H2', amount: 10000 });
    expect(late.body.data.report.total).toBe(60000);
    expect(late.body.data.bookings.at(-1).addedAfterSubmit).toBe(true);
    // a nil day can be submitted for yesterday
    const nil = await request(app).post(`/api/v1/hotel/days/${addDays(today, -1)}/submit`).set(bearer(hotel1));
    expect(nil.body.data.report.total).toBe(0);
  });

  it('is closed to store and Renamy staff', async () => {
    expect((await request(app).get('/api/v1/hotel/today').set(bearer(store))).status).toBe(404);
    expect((await request(app).get('/api/v1/hotel/today').set(bearer(ren1))).status).toBe(404);
  });
});

describe('duty calendar', () => {
  it('only the Super Admin sets a weekly pattern; staff see the right things', async () => {
    const m = lagosDate().slice(0, 7);
    expect((await request(app).post('/api/v1/rota/pattern').set(bearer(mgr)).send({ business: 'RENAMY', userId: ids['r.one'], month: m, weekdays: [1, 3, 5] })).status).toBe(403);
    expect((await request(app).post('/api/v1/rota/pattern').set(bearer(root)).send({ business: 'RENAMY', userId: ids['r.one'], month: m, weekdays: [1, 3, 5] })).status).toBe(200);
    await request(app).post('/api/v1/rota/pattern').set(bearer(root)).send({ business: 'RENAMY', userId: ids['r.two'], month: m, weekdays: [2, 4] });
    expect((await request(app).post('/api/v1/rota/pattern').set(bearer(ren1)).send({ business: 'RENAMY', userId: ids['r.one'], month: m, weekdays: [] })).status).toBe(403);
    const mine = (await request(app).get(`/api/v1/rota?business=RENAMY&month=${m}`).set(bearer(ren1))).body.data;
    expect(mine.staff).toHaveLength(1);
    expect(new Set(mine.entries.map((e: { userId: string }) => e.userId))).toEqual(new Set([ids['r.one']]));
    expect((await request(app).get(`/api/v1/rota?business=HOTEL&month=${m}`).set(bearer(ren1))).status).toBe(404);
    // store Sunday split shift
    const sunday = mine.days.find((d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0);
    const monday = mine.days.find((d: string) => new Date(`${d}T12:00:00Z`).getUTCDay() === 1);
    expect((await request(app).post('/api/v1/rota/set').set(bearer(root)).send({ business: 'STORE', userId: ids['s.one'], date: sunday, shift: 'MORNING' })).status).toBe(200);
    expect((await request(app).post('/api/v1/rota/set').set(bearer(root)).send({ business: 'STORE', userId: ids['s.one'], date: monday, shift: 'MORNING' })).status).toBe(400);
  });
});

describe('Renamy work reports and clock-in', () => {
  it('counts 9:01 as late and 9:00 as on time', () => {
    expect(lagosMinutes(new Date('2026-12-22T08:00:59Z'))).toBe(RESUME_MINUTES); // 9:00:59 Lagos
    expect(lagosMinutes(new Date('2026-12-22T08:01:00Z'))).toBe(RESUME_MINUTES + 1); // 9:01 Lagos
  });

  it('clocks in, refuses clock-out without a report, then clocks out after confirming', async () => {
    const { code } = (await request(app).get('/api/v1/renamy/clock-code').set(bearer(mgr))).body.data;
    expect((await request(app).get('/api/v1/renamy/clock-code').set(bearer(ren1))).status).toBe(403);
    expect((await request(app).post('/api/v1/renamy/clock').set(bearer(ren1)).send({ code: 'wrong-code-123456' })).body.error.code).toBe('INVALID_CODE');
    expect((await request(app).post('/api/v1/renamy/clock').set(bearer(ren1)).send({ code })).body.data.action).toBe('CLOCKED_IN');
    await new Promise((r) => setTimeout(r, 300));
    const told = (await request(app).get('/api/v1/notifications').set(bearer(root))).body.data.items as { title: string; body: string }[];
    expect(told[0].title).toMatch(/clocked in/);
    expect(told[0].body).toMatch(/^At \d{2}:\d{2}/);
    expect((await request(app).post('/api/v1/renamy/clock').set(bearer(ren1)).send({ code })).body.error.code).toBe('REPORT_REQUIRED');
    const today = lagosDate();
    const rep = await request(app).put(`/api/v1/renamy/me/reports/${today}`).set(bearer(ren1)).send({
      summary: 'Followed up two buyers and updated the price list', tasks: [{ title: 'Call buyer in Rotterdam', status: 'DONE' }, { title: 'Price list', status: 'IN_PROGRESS', note: 'waiting for cocoa price' }],
    });
    expect(rep.status).toBe(200);
    expect(rep.body.data.tasks).toHaveLength(2);
    expect((await request(app).put(`/api/v1/renamy/me/reports/${addDays(today, -1)}`).set(bearer(ren1)).send({ summary: 'late', tasks: [] })).status).toBe(403);
    expect((await request(app).post('/api/v1/renamy/clock').set(bearer(ren1)).send({ code })).body.data.action).toBe('CONFIRM_OUT');
    expect((await request(app).post('/api/v1/renamy/clock').set(bearer(ren1)).send({ code, confirmOut: true })).body.data.action).toBe('CLOCKED_OUT');
    // replacing the code makes the old one useless
    expect((await request(app).post('/api/v1/renamy/clock-code/regenerate').set(bearer(mgr))).status).toBe(403);
    await request(app).post('/api/v1/renamy/clock-code/regenerate').set(bearer(root));
    expect((await request(app).post('/api/v1/renamy/clock').set(bearer(ren2)).send({ code })).body.error.code).toBe('INVALID_CODE');
  });

  it('keeps work reports private', async () => {
    const other = await request(app).get('/api/v1/renamy/staff-reports').set(bearer(ren2));
    expect(other.status).toBe(403);
    const mineOnly = (await request(app).get('/api/v1/renamy/me/today').set(bearer(ren2))).body.data;
    expect(mineOnly.report).toBeNull();
    const all = (await request(app).get('/api/v1/renamy/staff-reports').set(bearer(mgr))).body.data;
    expect(all.reports).toHaveLength(1);
    const att = (await request(app).get('/api/v1/renamy/attendance').set(bearer(mgr))).body.data;
    expect(att.rows[0].reportSubmitted).toBe(true);
    expect((await request(app).get('/api/v1/renamy/me/today').set(bearer(store))).status).toBe(404);
  });
});

describe('imprest book', () => {
  it('works out the balance and numbers receipts', async () => {
    expect((await request(app).get('/api/v1/imprest/entries').set(bearer(hotel1))).status).toBe(403);
    expect((await request(app).put('/api/v1/imprest/counter').set(bearer(root)).send({ prefix: `ASH${lagosDate().slice(2, 4)}`, last: 93 })).status).toBe(200);
    const cats = (await request(app).get('/api/v1/imprest/categories').set(bearer(mgr))).body.data;
    const elec = cats.find((c: { name: string }) => c.name === 'Electricity').id;
    const d = lagosDate();
    await request(app).post('/api/v1/imprest/entries').set(bearer(mgr)).send({ entryDate: d, type: 'OPENING', description: 'Balance at go-live', amount: 151740 });
    expect((await request(app).post('/api/v1/imprest/entries').set(bearer(mgr)).send({ entryDate: d, type: 'OPENING', description: 'again', amount: 1 })).status).toBe(409);
    const e = await request(app).post('/api/v1/imprest/entries').set(bearer(mgr)).send({ entryDate: d, type: 'EXPENSE', description: 'Electricity', categoryId: elec, expenseFor: 'HOTEL', amount: 15000 });
    expect(e.body.data.currentBalance).toBe(136740);
    const list = (await request(app).get('/api/v1/imprest/entries').set(bearer(mgr))).body.data;
    expect(list.entries[0].receiptNo).toBe(`ASH${d.slice(2, 4)}-0095`);
    const cancel = await request(app).post(`/api/v1/imprest/entries/${e.body.data.id}/cancel`).set(bearer(mgr)).send({ reason: 'Entered twice' });
    expect(cancel.body.data.currentBalance).toBe(151740);
    const sum = (await request(app).get(`/api/v1/imprest/summary?from=${d}&to=${d}`).set(bearer(mgr))).body.data;
    expect(sum.total).toBe(0);
  });
});

describe('analytics and exports', () => {
  it('are for management only', async () => {
    expect((await request(app).get('/api/v1/analytics/summary').set(bearer(store))).status).toBe(403);
    expect((await request(app).get('/api/v1/exports/store').set(bearer(hotel1))).status).toBe(403);
    const s = await request(app).get('/api/v1/analytics/summary').set(bearer(mgr));
    expect(s.status).toBe(200);
    expect(s.body.data.series.length).toBe(30);
    expect(s.body.data.hotel.revenue).toBeGreaterThan(0);
    expect((await request(app).get('/api/v1/analytics/today').set(bearer(mgr))).status).toBe(200);
    const x = await request(app).get('/api/v1/exports/monthly').set(bearer(mgr));
    expect(x.status).toBe(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
  });
});

describe('management oversees but does not do staff work', () => {
  it('blocks store submits and booking changes, and keeps the audit log for the Super Admin', async () => {
    const day = lagosDate();
    const { rooms } = (await request(app).get('/api/v1/hotel/rooms').set(bearer(hotel1))).body.data;
    const added = await request(app).post('/api/v1/hotel/bookings').set(bearer(hotel1)).send({ roomId: rooms[0].id, stay: 'H2', amount: 10000 });
    const booking = added.body.data.bookings.at(-1);

    // Management can see the day but cannot cancel, edit or add bookings.
    expect((await request(app).get(`/api/v1/hotel/days/${day}`).set(bearer(mgr))).status).toBe(200);
    expect((await request(app).post(`/api/v1/hotel/bookings/${booking.id}/cancel`).set(bearer(mgr)).send({ reason: 'no reason' })).status).toBe(403);
    expect((await request(app).post('/api/v1/hotel/bookings').set(bearer(mgr)).send({ roomId: rooms[0].id, stay: 'H2', amount: 1 })).status).toBe(403);
    expect((await request(app).post('/api/v1/store/reports').set(bearer(mgr)).send({ pos: 1, cash: 0, system: 1, margin: 0, transactions: 1, snooker: null, businessDate: addDays(day, -5) })).status).toBe(403);

    // Super Admin can still step in, and every step is in the activity log.
    const cancel = await request(app).post(`/api/v1/hotel/bookings/${booking.id}/cancel`).set(bearer(root)).send({ reason: 'Guest left, refunded' });
    expect(cancel.status).toBe(200);
    expect((await request(app).get('/api/v1/audit').set(bearer(mgr))).status).toBe(403);
    const log = await request(app).get('/api/v1/audit?sensitive=1').set(bearer(root));
    expect(log.status).toBe(200);
    const row = log.body.data.rows.find((r: { action: string; entityId: string }) => r.action === 'hotel.booking_cancelled' && r.entityId === booking.id);
    expect(row).toMatchObject({ actorRole: 'SUPER_ADMIN', sensitive: true, after: { reason: 'Guest left, refunded' } });
    expect(row.before.amount).toBe(10000);
  });
});
