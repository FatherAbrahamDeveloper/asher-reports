import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { RequestHandler, Request } from 'express';
import { eq } from 'drizzle-orm';
import { env } from '../config/env.js';
import { db } from '../db/client.js';
import { users, companies } from '../db/schema.js';
import { forbidden, notFound, unauthenticated } from './errors.js';
import { hasPermission, isManagementRole, type Business, type Permission, type Role } from './permissions.js';

// ---------- Passwords ----------
const COMMON = new Set(['password', 'password1', '12345678', '123456789', 'qwerty123', 'asher123', 'admin123', 'iloveyou']);
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return 'Password must be at least 8 characters';
  if (COMMON.has(pw.toLowerCase())) return 'This password is too common';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Use both letters and numbers';
  return null;
}
export const hashPassword = (pw: string) => bcrypt.hash(pw, 12);
export const verifyPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

// ---------- Tokens ----------
type AccessClaims = { sub: string; tv: number };
export const signAccessToken = (userId: string, tokenVersion: number) =>
  jwt.sign({ tv: tokenVersion } satisfies Omit<AccessClaims, 'sub'>, env.JWT_ACCESS_SECRET, {
    subject: userId, algorithm: 'HS256', expiresIn: `${env.ACCESS_TOKEN_MINUTES}m`,
  });
export const newRefreshToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

// ---------- Request user ----------
export type AuthUser = {
  id: string;
  fullName: string;
  role: Role;
  companyId: string | null;
  business: Business | null; // set for staff; null for management roles (they see all)
  mustChangePassword: boolean;
};

declare module 'express-serve-static-core' {
  interface Request { user?: AuthUser }
}

export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return next(unauthenticated());
  let claims: AccessClaims;
  try {
    claims = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as AccessClaims;
  } catch {
    return next(unauthenticated('Your session has expired'));
  }
  // Load the user each time so deactivation and role changes take effect immediately.
  const [row] = await db
    .select({ u: users, c: companies })
    .from(users)
    .leftJoin(companies, eq(users.companyId, companies.id))
    .where(eq(users.id, claims.sub))
    .limit(1);
  if (!row || row.u.status !== 'ACTIVE' || !row.u.role || row.u.tokenVersion !== claims.tv) {
    return next(unauthenticated('Your session is no longer valid'));
  }
  const role = row.u.role as Role;
  req.user = {
    id: row.u.id,
    fullName: row.u.fullName,
    role,
    companyId: row.u.companyId,
    business: isManagementRole(role) ? null : ((row.c?.code as Business | undefined) ?? null),
    mustChangePassword: row.u.mustChangePassword,
  };
  next();
};

export const requirePermission = (p: Permission): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(unauthenticated());
  if (!hasPermission(req.user.role, p)) return next(forbidden());
  next();
};

/** True if the signed-in user may see data for this business. Staff see only their own. */
export function canAccessBusiness(user: AuthUser, business: Business): boolean {
  if (isManagementRole(user.role)) return true;
  return user.business === business;
}

export const requireBusiness = (business: Business): RequestHandler => (req, _res, next) => {
  if (!req.user) return next(unauthenticated());
  // 404 rather than 403, so staff can't tell the other business exists in the app.
  if (!canAccessBusiness(req.user, business)) return next(notFound('Route not found'));
  next();
};

export const clientInfo = (req: Request) => ({ ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null });
