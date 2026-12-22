import { Router, type Response } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { users, refreshTokens, companies } from '../../db/schema.js';
import { env } from '../../config/env.js';
import {
  authenticate, hashPassword, newRefreshToken, passwordProblem, sha256, signAccessToken, verifyPassword,
} from '../../core/auth.js';
import { AppError, badRequest, conflict, unauthenticated } from '../../core/errors.js';
import { loginLimiter, normaliseEmail, normalisePhone, normaliseUsername, ok, signupLimiter } from '../../core/http.js';
import { BUSINESSES, permissionsFor, type Role } from '../../core/permissions.js';
import { decodePhoto } from '../../core/photo.js';
import { audit } from '../../core/audit.js';

export const authRouter = Router();

const COOKIE = 'ar_rt';
const COOKIE_PATH = '/api/v1/auth';
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= hashPassword(crypto.randomUUID()));

function setRefreshCookie(res: Response, token: string) {
  res.cookie(COOKIE, token, {
    httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax', path: COOKIE_PATH,
    maxAge: env.REFRESH_TOKEN_DAYS * 86_400_000,
  });
}
const clearRefreshCookie = (res: Response) => res.clearCookie(COOKIE, { path: COOKIE_PATH });

async function issueSession(res: Response, userId: string, tokenVersion: number, familyId: string = crypto.randomUUID()) {
  const refresh = newRefreshToken();
  await db.insert(refreshTokens).values({
    userId, tokenHash: sha256(refresh), familyId,
    expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 86_400_000),
  });
  setRefreshCookie(res, refresh);
  return signAccessToken(userId, tokenVersion);
}

// ---------- Sign up (account waits for Super Admin approval) ----------
const signupSchema = z.object({
  fullName: z.string().trim().min(3).max(100),
  username: z.string().trim().min(3).max(30).regex(/^[a-zA-Z0-9._]+$/, 'Letters, numbers, dot and underscore only').optional().or(z.literal('').transform(() => undefined)),
  email: z.string().trim().email().max(120).optional().or(z.literal('').transform(() => undefined)),
  phone: z.string().trim().min(7).max(20).optional().or(z.literal('').transform(() => undefined)),
  password: z.string().min(8).max(128),
  business: z.enum(BUSINESSES),
  photo: z.string().min(1, 'A profile photo is required'),
  photoFaceChecked: z.boolean().default(false),
  consent: z.literal(true, { message: 'You must agree to the photo consent' }),
}).refine((v) => v.username || v.email || v.phone, { message: 'Enter a phone number, username or email', path: ['phone'] });

authRouter.post('/signup', signupLimiter, async (req, res) => {
  const input = signupSchema.parse(req.body);
  const pwIssue = passwordProblem(input.password);
  if (pwIssue) throw badRequest(pwIssue, [{ field: 'password', message: pwIssue }]);
  const { bytes, mime } = decodePhoto(input.photo);

  const username = input.username ? normaliseUsername(input.username) : null;
  const email = input.email ? normaliseEmail(input.email) : null;
  const phone = input.phone ? normalisePhone(input.phone) : null;
  if (phone && phone.length < 10) throw badRequest('Phone number looks incomplete', [{ field: 'phone', message: 'Phone number looks incomplete' }]);

  const clashes = await db.select({ username: users.username, email: users.email, phone: users.phone }).from(users).where(
    or(
      username ? eq(users.username, username) : sql`false`,
      email ? eq(users.email, email) : sql`false`,
      phone ? eq(users.phone, phone) : sql`false`,
    ),
  );
  if (clashes.length) {
    const details = [] as { field: string; message: string }[];
    if (clashes.some((c) => username && c.username === username)) details.push({ field: 'username', message: 'This username is taken' });
    if (clashes.some((c) => email && c.email === email)) details.push({ field: 'email', message: 'This email is already registered' });
    if (clashes.some((c) => phone && c.phone === phone)) details.push({ field: 'phone', message: 'This phone number is already registered' });
    throw conflict('An account with these details already exists', details);
  }

  const [created] = await db.insert(users).values({
    fullName: input.fullName, username, email, phone,
    passwordHash: await hashPassword(input.password),
    requestedBusiness: input.business,
    status: 'PENDING',
    photo: bytes, photoMime: mime, photoFaceChecked: input.photoFaceChecked,
    consentAt: new Date(),
  }).returning({ id: users.id });

  await audit(req, { action: 'user.signup', entity: 'user', entityId: created.id, actorId: created.id, after: { fullName: input.fullName, requestedBusiness: input.business } });
  ok(res, { status: 'PENDING', message: 'Account created. A Super Admin must approve it before you can sign in.' }, 201);
});

// ---------- Login ----------
const loginSchema = z.object({ identifier: z.string().trim().min(1).max(120), password: z.string().min(1).max(128) });

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { identifier, password } = loginSchema.parse(req.body);
  const lookups = [eq(users.username, normaliseUsername(identifier))];
  if (identifier.includes('@')) lookups.push(eq(users.email, normaliseEmail(identifier)));
  const phone = normalisePhone(identifier);
  if (phone.length >= 10) lookups.push(eq(users.phone, phone));

  const [user] = await db.select().from(users).where(or(...lookups)).limit(1);
  const generic = () => new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect login details');

  if (!user) {
    await verifyPassword(password, await dummyHash()); // even out timing so unknown users can't be detected
    throw generic();
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new AppError(423, 'ACCOUNT_LOCKED', 'Too many wrong attempts. Try again in a few minutes or ask the Super Admin to reset your password.');
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    const fails = user.failedLogins + 1;
    await db.update(users).set({
      failedLogins: fails >= MAX_FAILS ? 0 : fails,
      lockedUntil: fails >= MAX_FAILS ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
    }).where(eq(users.id, user.id));
    await audit(req, { action: 'auth.login_failed', entity: 'user', entityId: user.id, actorId: user.id, after: { fails } });
    throw generic();
  }
  // Status is only revealed after a correct password.
  if (user.status === 'PENDING') throw new AppError(403, 'ACCOUNT_PENDING', 'Your account is waiting for approval by the Super Admin.');
  if (user.status === 'REJECTED') throw new AppError(403, 'ACCOUNT_REJECTED', 'Your account request was not approved. Please speak to management.');
  if (user.status === 'DEACTIVATED' || !user.role) throw new AppError(403, 'ACCOUNT_DEACTIVATED', 'Your account has been deactivated. Please speak to management.');

  await db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const accessToken = await issueSession(res, user.id, user.tokenVersion);
  await audit(req, { action: 'auth.login', entity: 'user', entityId: user.id, actorId: user.id });
  ok(res, { accessToken });
});

// ---------- Refresh (rotates the refresh token; reuse of an old one ends every session in that family) ----------
authRouter.post('/refresh', async (req, res) => {
  const token = req.cookies?.[COOKIE] as string | undefined;
  if (!token) throw unauthenticated();
  const [stored] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(token))).limit(1);
  if (!stored) { clearRefreshCookie(res); throw unauthenticated(); }
  if (stored.revokedAt) {
    await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.familyId, stored.familyId), isNull(refreshTokens.revokedAt)));
    await audit(req, { action: 'auth.refresh_reuse', entity: 'user', entityId: stored.userId, actorId: stored.userId });
    clearRefreshCookie(res);
    throw unauthenticated('Please sign in again');
  }
  if (stored.expiresAt < new Date()) { clearRefreshCookie(res); throw unauthenticated('Please sign in again'); }
  const [user] = await db.select().from(users).where(eq(users.id, stored.userId)).limit(1);
  if (!user || user.status !== 'ACTIVE') { clearRefreshCookie(res); throw unauthenticated(); }
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.id, stored.id));
  const accessToken = await issueSession(res, user.id, user.tokenVersion, stored.familyId);
  ok(res, { accessToken });
});

authRouter.post('/logout', async (req, res) => {
  const token = req.cookies?.[COOKIE] as string | undefined;
  if (token) {
    const [stored] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, sha256(token))).limit(1);
    if (stored) {
      await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.familyId, stored.familyId), isNull(refreshTokens.revokedAt)));
      await audit(req, { action: 'auth.logout', entity: 'user', entityId: stored.userId, actorId: stored.userId });
    }
  }
  clearRefreshCookie(res);
  ok(res, { loggedOut: true });
});

// ---------- Current user ----------
authRouter.get('/me', authenticate, async (req, res) => {
  const u = req.user!;
  const [row] = await db.select({
    id: users.id, fullName: users.fullName, username: users.username, email: users.email, phone: users.phone,
    hasPhoto: sql<boolean>`${users.photo} is not null`,
  }).from(users).where(eq(users.id, u.id));
  const visible = u.business
    ? await db.select({ code: companies.code, name: companies.name }).from(companies).where(eq(companies.code, u.business))
    : await db.select({ code: companies.code, name: companies.name }).from(companies).where(eq(companies.active, true));
  ok(res, {
    user: { ...row, role: u.role, business: u.business, mustChangePassword: u.mustChangePassword },
    permissions: permissionsFor(u.role as Role),
    businesses: visible, // staff only ever see their own business here
  });
});

authRouter.get('/me/photo', authenticate, async (req, res) => {
  const [row] = await db.select({ photo: users.photo, mime: users.photoMime }).from(users).where(eq(users.id, req.user!.id));
  if (!row?.photo) throw new AppError(404, 'NOT_FOUND', 'No photo');
  res.setHeader('Content-Type', row.mime ?? 'image/jpeg');
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(row.photo);
});

const changePwSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128) });
authRouter.post('/change-password', authenticate, async (req, res) => {
  const { currentPassword, newPassword } = changePwSchema.parse(req.body);
  const [user] = await db.select().from(users).where(eq(users.id, req.user!.id));
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw badRequest('Current password is incorrect', [{ field: 'currentPassword', message: 'Current password is incorrect' }]);
  }
  const issue = passwordProblem(newPassword);
  if (issue) throw badRequest(issue, [{ field: 'newPassword', message: issue }]);
  await db.update(users).set({
    passwordHash: await hashPassword(newPassword), mustChangePassword: false, tokenVersion: user.tokenVersion + 1,
  }).where(eq(users.id, user.id));
  await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.userId, user.id), isNull(refreshTokens.revokedAt)));
  const accessToken = await issueSession(res, user.id, user.tokenVersion + 1);
  await audit(req, { action: 'auth.password_changed', entity: 'user', entityId: user.id });
  ok(res, { accessToken });
});
