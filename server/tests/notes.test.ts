import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/client.js';

const app = createApp();
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')}`;
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const login = async (identifier: string, password: string) => (await request(app).post('/api/v1/auth/login').send({ identifier, password })).body.data.accessToken as string;
let root = '', mgr = '', staff = '';
async function make(username: string, business: string, role: string) {
  await request(app).post('/api/v1/auth/signup').send({ fullName: username, username, password: 'Pass2026xx', business, photo, consent: true });
  const u = (await request(app).get('/api/v1/users?status=PENDING').set(bearer(root))).body.data.find((x: { username: string }) => x.username === username);
  await request(app).post(`/api/v1/users/${u.id}/approve`).set(bearer(root)).send({ role, business });
  return login(username, 'Pass2026xx');
}
beforeAll(async () => {
  root = await login('root', 'RootPass2026');
  mgr = await make('notes.mgr', 'STORE', 'MANAGEMENT');
  staff = await make('notes.staff', 'STORE', 'STORE_STAFF');
});
afterAll(async () => { await pool.end(); });

describe('management notes', () => {
  it('are private to each person and closed to staff', async () => {
    const a = await request(app).post('/api/v1/notes').set(bearer(root)).send({ body: 'Call LAWMA about the bill' });
    expect(a.status).toBe(201);
    expect((await request(app).get('/api/v1/notes').set(bearer(mgr))).body.data).toHaveLength(0);
    expect((await request(app).patch(`/api/v1/notes/${a.body.data.id}`).set(bearer(mgr)).send({ body: 'x' })).status).toBe(404);
    expect((await request(app).get('/api/v1/notes').set(bearer(staff))).status).toBe(403);
    const p = await request(app).patch(`/api/v1/notes/${a.body.data.id}`).set(bearer(root)).send({ pinned: true });
    expect(p.body.data.pinned).toBe(true);
    expect((await request(app).delete(`/api/v1/notes/${a.body.data.id}`).set(bearer(root))).status).toBe(200);
  });
});
