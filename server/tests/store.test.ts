import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/client.js';
import { addDays, lagosDate } from '../src/core/time.js';

const app = createApp();
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/v1/auth/login').send({ identifier, password })).body.data.accessToken as string;

let root = '', store1 = '', store2 = '', hotel = '', renamy = '';
async function make(fullName: string, username: string, business: string, role: string) {
  await request(app).post('/api/v1/auth/signup').send({ fullName, username, password: 'Pass2026xx', business, photo, consent: true });
  const list = await request(app).get('/api/v1/users?status=PENDING').set(bearer(root));
  const u = list.body.data.find((x: { username: string }) => x.username === username);
  await request(app).post(`/api/v1/users/${u.id}/approve`).set(bearer(root)).send({ role, business });
  return login(username, 'Pass2026xx');
}

const good = { pos: 193350, cash: 800, system: 194150, margin: 41127, transactions: 21, snooker: null };

beforeAll(async () => {
  root = await login('root', 'RootPass2026');
  store1 = await make('Store One', 'store.one', 'STORE', 'STORE_STAFF');
  store2 = await make('Store Two', 'store.two', 'STORE', 'STORE_STAFF');
  hotel = await make('Hotel Person', 'hotel.p', 'HOTEL', 'HOTEL_STAFF');
  renamy = await make('Renamy Person', 'renamy.p', 'RENAMY', 'RENAMY_STAFF');
});
afterAll(async () => { await pool.end(); });

describe('store daily report', () => {
  it('keeps hotel and Renamy staff out of the store', async () => {
    expect((await request(app).get('/api/v1/store/reports/today').set(bearer(hotel))).status).toBe(404);
    expect((await request(app).get('/api/v1/store/reports/today').set(bearer(renamy))).status).toBe(404);
    const me = await request(app).get('/api/v1/auth/me').set(bearer(renamy));
    expect(me.body.data.businesses.map((b: { code: string }) => b.code)).toEqual(['RENAMY']);
  });

  it('requires a reason when POS + Cash does not match System', async () => {
    const r = await request(app).post('/api/v1/store/reports').set(bearer(store1)).send({ ...good, system: 190000 });
    expect(r.status).toBe(400);
    expect(r.body.error.details[0].field).toBe('discrepancyReason');
  });

  it('submits once per day and colleagues can see it', async () => {
    const r = await request(app).post('/api/v1/store/reports').set(bearer(store1)).send({ ...good, idempotencyKey: 'key-abc-123' });
    expect(r.status).toBe(201);
    expect(r.body.data.report.businessDate).toBe(lagosDate());
    expect(r.body.data.report.excess).toBeNull();
    // same phone retrying after losing signal: no duplicate
    const retry = await request(app).post('/api/v1/store/reports').set(bearer(store1)).send({ ...good, idempotencyKey: 'key-abc-123' });
    expect(retry.status).toBe(200);
    expect(retry.body.data.duplicate).toBe(true);
    // a second report for the same day is refused
    const second = await request(app).post('/api/v1/store/reports').set(bearer(store2)).send(good);
    expect(second.status).toBe(409);
    const today = await request(app).get('/api/v1/store/reports/today').set(bearer(store2));
    expect(today.body.data.report.submittedByName).toBe('Store One');
  });

  it('counts till expenses: POS + Cash + Expenses = System', async () => {
    const r = await request(app).post('/api/v1/store/reports').set(bearer(root))
      .send({ ...good, businessDate: addDays(lagosDate(), -10), pos: 231350, cash: 15810, expenses: 500, system: 247660 });
    expect(r.status).toBe(201);
    expect(r.body.data.report.shortage).toBeNull();
    expect(r.body.data.report.excess).toBeNull();
  });

  it('records excess and shortage from the difference', async () => {
    const y = addDays(lagosDate(), -1);
    const r = await request(app).post('/api/v1/store/reports').set(bearer(store2))
      .send({ ...good, businessDate: y, pos: 118950, cash: 0, system: 115450, discrepancyReason: 'Customer paid twice on POS' });
    expect(r.status).toBe(201);
    expect(r.body.data.report.excess).toBe(3500);
    expect(r.body.data.report.shortage).toBeNull();
  });

  it('stops staff entering old reports, but management can', async () => {
    const old = addDays(lagosDate(), -5);
    expect((await request(app).post('/api/v1/store/reports').set(bearer(store1)).send({ ...good, businessDate: old })).status).toBe(403);
    expect((await request(app).post('/api/v1/store/reports').set(bearer(root)).send({ ...good, businessDate: old })).status).toBe(201);
    expect((await request(app).post('/api/v1/store/reports').set(bearer(root)).send({ ...good, businessDate: addDays(lagosDate(), 1) })).status).toBe(400);
  });

  it('locks reports; corrections need a manager to allow them and keep history', async () => {
    const today = (await request(app).get('/api/v1/store/reports/today').set(bearer(store1))).body.data.report;
    const edit = { ...good, margin: 40000, changeReason: 'Margin typed wrongly' };
    // a colleague who didn't submit it can't change it
    expect((await request(app).put(`/api/v1/store/reports/${today.id}`).set(bearer(store2)).send(edit)).status).toBe(403);

    const reqC = await request(app).post(`/api/v1/store/reports/${today.id}/correction-request`).set(bearer(store2)).send({ reason: 'Margin is wrong' });
    expect(reqC.status).toBe(201);
    const list = await request(app).get('/api/v1/store/corrections').set(bearer(root));
    expect(list.body.data).toHaveLength(1);
    expect((await request(app).get('/api/v1/store/corrections').set(bearer(store1))).status).toBe(403);

    await request(app).post(`/api/v1/store/corrections/${reqC.body.data.correctionId}/decide`).set(bearer(root)).send({ decision: 'ALLOW' });
    // the person who asked can now make the allowed correction
    const fixed = await request(app).put(`/api/v1/store/reports/${today.id}`).set(bearer(store2)).send(edit);
    expect(fixed.status).toBe(200);
    expect(fixed.body.data.report.margin).toBe(40000);
    expect(fixed.body.data.report.version).toBe(2);
    // locked again for them afterwards
    expect((await request(app).put(`/api/v1/store/reports/${today.id}`).set(bearer(store2)).send(edit)).status).toBe(403);

    const detail = await request(app).get(`/api/v1/store/reports/by-date/${today.businessDate}`).set(bearer(store2));
    expect(detail.body.data.revisions).toHaveLength(1);
    expect(detail.body.data.revisions[0].data.margin).toBe(41127);
  });

  it('lists recent reports newest first', async () => {
    const r = await request(app).get('/api/v1/store/reports').set(bearer(store2));
    expect(r.body.data.reports.length).toBe(4);
    expect(r.body.data.reports[0].businessDate).toBe(lagosDate());
  });
});
