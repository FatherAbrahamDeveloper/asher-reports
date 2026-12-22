import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/client.js';

const app = createApp();
// Smallest thing that passes the JPEG signature check.
const photo = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]).toString('base64')}`;

const login = (identifier: string, password: string) => request(app).post('/api/v1/auth/login').send({ identifier, password });
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

let rootToken = '';
async function signupAndApprove(opts: { fullName: string; phone?: string; username?: string; business: 'STORE' | 'HOTEL'; role: string; password: string }) {
  const s = await request(app).post('/api/v1/auth/signup').send({ ...opts, photo, consent: true });
  expect(s.status).toBe(201);
  const list = await request(app).get('/api/v1/users?status=PENDING').set(bearer(rootToken));
  const u = list.body.data.find((x: { fullName: string }) => x.fullName === opts.fullName);
  const a = await request(app).post(`/api/v1/users/${u.id}/approve`).set(bearer(rootToken)).send({ role: opts.role, business: opts.role.endsWith('STAFF') ? opts.business : null });
  expect(a.status).toBe(200);
  return u.id as string;
}

beforeAll(async () => {
  const r = await login('root', 'RootPass2026');
  expect(r.status).toBe(200);
  rootToken = r.body.data.accessToken;
});
afterAll(async () => { await pool.end(); });

describe('sign-up and approval', () => {
  it('creates a pending account that cannot sign in yet', async () => {
    const s = await request(app).post('/api/v1/auth/signup').send({
      fullName: 'Pending Person', phone: '0803 111 2222', password: 'Store2026x', business: 'STORE', photo, consent: true,
    });
    expect(s.status).toBe(201);
    const l = await login('08031112222', 'Store2026x');
    expect(l.status).toBe(403);
    expect(l.body.error.code).toBe('ACCOUNT_PENDING');
  });

  it('does not reveal pending status to someone with the wrong password', async () => {
    const l = await login('08031112222', 'wrongpass1');
    expect(l.status).toBe(401);
    expect(l.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects duplicates, missing consent, weak passwords and fake photos', async () => {
    const dup = await request(app).post('/api/v1/auth/signup').send({ fullName: 'Dup', phone: '+2348031112222', password: 'Store2026x', business: 'STORE', photo, consent: true });
    expect(dup.status).toBe(409);
    const noConsent = await request(app).post('/api/v1/auth/signup').send({ fullName: 'No Consent', phone: '08030000001', password: 'Store2026x', business: 'STORE', photo, consent: false });
    expect(noConsent.status).toBe(400);
    const weak = await request(app).post('/api/v1/auth/signup').send({ fullName: 'Weak', phone: '08030000002', password: 'password', business: 'STORE', photo, consent: true });
    expect(weak.status).toBe(400);
    const fake = await request(app).post('/api/v1/auth/signup').send({ fullName: 'Fake', phone: '08030000003', password: 'Store2026x', business: 'STORE', photo: `data:image/jpeg;base64,${Buffer.from('not an image').toString('base64')}`, consent: true });
    expect(fake.status).toBe(400);
  });
});

describe('roles and business separation', () => {
  let storeToken = '';
  let hotelToken = '';
  let mgmtToken = '';
  let storeId = '';

  beforeAll(async () => {
    storeId = await signupAndApprove({ fullName: 'Store Staff', phone: '08032223333', business: 'STORE', role: 'STORE_STAFF', password: 'Store2026x' });
    await signupAndApprove({ fullName: 'Hotel Staff', username: 'hotel.ade', business: 'HOTEL', role: 'HOTEL_STAFF', password: 'Hotel2026x' });
    await signupAndApprove({ fullName: 'Manager One', username: 'manager1', business: 'STORE', role: 'MANAGEMENT', password: 'Manage2026x' });
    storeToken = (await login('+234 803 222 3333', 'Store2026x')).body.data.accessToken; // phone in a different format
    hotelToken = (await login('HOTEL.ADE', 'Hotel2026x')).body.data.accessToken; // username is case-insensitive
    mgmtToken = (await login('manager1', 'Manage2026x')).body.data.accessToken;
  });

  it('store staff only ever see the store', async () => {
    const me = await request(app).get('/api/v1/auth/me').set(bearer(storeToken));
    expect(me.body.data.user.business).toBe('STORE');
    expect(me.body.data.businesses.map((b: { code: string }) => b.code)).toEqual(['STORE']);
    expect(me.body.data.permissions).not.toContain('hotel.read');
    expect(me.body.data.permissions).not.toContain('analytics.read');
    const c = await request(app).get('/api/v1/companies').set(bearer(storeToken));
    expect(c.body.data.map((b: { code: string }) => b.code)).toEqual(['STORE']);
  });

  it('hotel staff only ever see the hotel', async () => {
    const me = await request(app).get('/api/v1/auth/me').set(bearer(hotelToken));
    expect(me.body.data.businesses.map((b: { code: string }) => b.code)).toEqual(['HOTEL']);
    expect(me.body.data.permissions).not.toContain('store.read');
  });

  it('management sees both businesses but cannot approve accounts', async () => {
    const me = await request(app).get('/api/v1/auth/me').set(bearer(mgmtToken));
    expect(me.body.data.businesses.map((b: { code: string }) => b.code).sort()).toEqual(['HOTEL', 'RENAMY', 'STORE']);
    expect((await request(app).get('/api/v1/users').set(bearer(mgmtToken))).status).toBe(200);
    expect((await request(app).post(`/api/v1/users/${storeId}/deactivate`).set(bearer(mgmtToken))).status).toBe(403);
  });

  it('staff cannot reach user management', async () => {
    expect((await request(app).get('/api/v1/users').set(bearer(storeToken))).status).toBe(403);
    expect((await request(app).get('/api/v1/users').set(bearer(hotelToken))).status).toBe(403);
  });

  it('a staff role cannot be tied to the wrong business', async () => {
    const r = await request(app).patch(`/api/v1/users/${storeId}/role`).set(bearer(rootToken)).send({ role: 'STORE_STAFF', business: 'HOTEL' });
    expect(r.status).toBe(400);
  });

  it('deactivation ends access straight away', async () => {
    const id = await signupAndApprove({ fullName: 'Leaving Staff', phone: '08035556666', business: 'HOTEL', role: 'HOTEL_STAFF', password: 'Hotel2026y' });
    const t = (await login('08035556666', 'Hotel2026y')).body.data.accessToken;
    expect((await request(app).get('/api/v1/auth/me').set(bearer(t))).status).toBe(200);
    expect((await request(app).post(`/api/v1/users/${id}/deactivate`).set(bearer(rootToken)).send({})).status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set(bearer(t))).status).toBe(401);
    expect((await login('08035556666', 'Hotel2026y')).body.error.code).toBe('ACCOUNT_DEACTIVATED');
  });

  it('the last Super Admin cannot be removed', async () => {
    const me = await request(app).get('/api/v1/auth/me').set(bearer(rootToken));
    const r = await request(app).patch(`/api/v1/users/${me.body.data.user.id}/role`).set(bearer(rootToken)).send({ role: 'MANAGEMENT' });
    expect(r.status).toBe(409);
  });

  it('password reset gives a temporary password that must be changed', async () => {
    const r = await request(app).post(`/api/v1/users/${storeId}/reset-password`).set(bearer(rootToken));
    const temp = r.body.data.temporaryPassword;
    expect((await request(app).get('/api/v1/auth/me').set(bearer(storeToken))).status).toBe(401); // old session ended
    const l = await login('08032223333', temp);
    const me = await request(app).get('/api/v1/auth/me').set(bearer(l.body.data.accessToken));
    expect(me.body.data.user.mustChangePassword).toBe(true);
    const ch = await request(app).post('/api/v1/auth/change-password').set(bearer(l.body.data.accessToken)).send({ currentPassword: temp, newPassword: 'NewStore2026' });
    expect(ch.status).toBe(200);
  });
});

describe('sessions', () => {
  it('locks the account after 5 wrong passwords', async () => {
    await request(app).post('/api/v1/auth/signup').send({ fullName: 'Lock Test', username: 'locktest', password: 'Lock2026xx', business: 'STORE', photo, consent: true });
    for (let i = 0; i < 5; i++) await login('locktest', 'wrong-pass-1');
    const r = await login('locktest', 'Lock2026xx');
    expect(r.status).toBe(423);
  });

  it('rotates refresh tokens and blocks reuse of an old one', async () => {
    const agent = request.agent(app);
    const l = await agent.post('/api/v1/auth/login').send({ identifier: 'root', password: 'RootPass2026' });
    const first = l.headers['set-cookie'][0].split(';')[0];
    const r1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', first);
    expect(r1.status).toBe(200);
    const second = r1.headers['set-cookie'][0].split(';')[0];
    const reuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', first);
    expect(reuse.status).toBe(401);
    // the reuse ended the whole family, including the newer token
    const after = await request(app).post('/api/v1/auth/refresh').set('Cookie', second);
    expect(after.status).toBe(401);
  });

  it('rejects requests without a valid token', async () => {
    expect((await request(app).get('/api/v1/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/v1/auth/me').set(bearer('nonsense'))).status).toBe(401);
  });
});
