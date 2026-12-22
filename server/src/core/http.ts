import type { Response } from 'express';
import { rateLimit } from 'express-rate-limit';

export const ok = (res: Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });

const limiter = (windowMinutes: number, limit: number, message: string) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === 'test',
    handler: (_req, res) => res.status(429).json({ success: false, error: { code: 'RATE_LIMITED', message } }),
  });

export const loginLimiter = limiter(15, 20, 'Too many sign-in attempts. Please wait a few minutes.');
export const signupLimiter = limiter(60, 10, 'Too many sign-up attempts. Please try again later.');
export const apiLimiter = limiter(1, 300, 'Too many requests. Please slow down.');

/** Normalise identifiers so "08031234567", "+2348031234567" and "234 803 123 4567" match. */
export function normalisePhone(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('234')) d = '0' + d.slice(3);
  return d;
}
export const normaliseEmail = (e: string) => e.trim().toLowerCase();
export const normaliseUsername = (u: string) => u.trim().toLowerCase();
