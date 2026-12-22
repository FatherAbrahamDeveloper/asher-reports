import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { companies } from '../../db/schema.js';
import { authenticate } from '../../core/auth.js';
import { ok } from '../../core/http.js';
import { lagosDate } from '../../core/time.js';

export const companiesRouter = Router();
companiesRouter.use(authenticate);

/** Businesses the signed-in user may see, with today's business date. Staff only get their own. */
companiesRouter.get('/', async (req, res) => {
  const u = req.user!;
  const rows = await db.select({ code: companies.code, name: companies.name, dayEndHour: companies.dayEndHour })
    .from(companies)
    .where(u.business ? eq(companies.code, u.business) : eq(companies.active, true));
  const today = lagosDate();
  ok(res, rows.map((r) => ({ ...r, businessDate: today })));
});
