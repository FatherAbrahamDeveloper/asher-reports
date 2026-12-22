// Safe to run more than once: it only adds what is missing.
import { eq } from 'drizzle-orm';
import { pathToFileURL } from 'node:url';
import { db, pool } from './client.js';
import { companies, expenseCategories, hotelRates, hotelRooms, users } from './schema.js';
import { env } from '../config/env.js';
import { hashPassword, passwordProblem } from '../core/auth.js';
import { normaliseUsername } from '../core/http.js';

export async function seed() {
  await db.insert(companies).values([
    { code: 'STORE', name: 'Asher Superstores', reportTitle: 'ASHER STORES REPORT', dayEndHour: 21 },
    { code: 'HOTEL', name: 'Asher Hotel and Suites', reportTitle: 'ASHER SUITES REPORT', dayEndHour: 24 },
    { code: 'RENAMY', name: 'Renamy Global Resources', reportTitle: 'RENAMY DAILY WORK REPORT', dayEndHour: 17 },
  ]).onConflictDoNothing();

  const [hotel] = await db.select().from(companies).where(eq(companies.code, 'HOTEL'));
  await db.insert(hotelRooms).values([
    { companyId: hotel.id, number: '301', type: 'STANDARD', sortOrder: 1 },
    { companyId: hotel.id, number: '302', type: 'STANDARD', sortOrder: 2 },
    { companyId: hotel.id, number: '303', type: 'STANDARD', sortOrder: 3 },
    { companyId: hotel.id, number: '304', type: 'STANDARD', sortOrder: 4 },
    { companyId: hotel.id, number: '306', type: 'SUITE', sortOrder: 5 },
  ]).onConflictDoNothing();

  const existingRates = await db.select({ id: hotelRates.id }).from(hotelRates).limit(1);
  if (!existingRates.length) {
    const from = '2026-12-01';
    await db.insert(hotelRates).values([
      { roomType: 'STANDARD', stay: 'H2', price: 10_000, effectiveFrom: from },
      { roomType: 'STANDARD', stay: 'H3', price: 15_000, effectiveFrom: from },
      { roomType: 'STANDARD', stay: 'H6', price: 20_000, effectiveFrom: from },
      { roomType: 'STANDARD', stay: 'NIGHT', price: 30_000, effectiveFrom: from },
      { roomType: 'SUITE', stay: 'H2', price: 15_000, effectiveFrom: from },
      { roomType: 'SUITE', stay: 'H3', price: 20_000, effectiveFrom: from },
      { roomType: 'SUITE', stay: 'H6', price: 25_000, effectiveFrom: from },
      { roomType: 'SUITE', stay: 'NIGHT', price: 40_000, effectiveFrom: from },
    ]);
  }

  // Categories taken from the existing imprest and hotel expense sheets. Management can add more.
  const cats = ['Electricity', 'Fuel', 'DSTV', 'Internet Subscription', 'LAWMA', 'Transportation', 'Repairs and Maintenance',
    'Cleaning Supplies', 'Staff Welfare', 'Refreshments', 'Refunds', 'Others'];
  await db.insert(expenseCategories).values(cats.map((name) => ({ name }))).onConflictDoNothing();

  if (env.SUPER_ADMIN_USERNAME && env.SUPER_ADMIN_PASSWORD) {
    const username = normaliseUsername(env.SUPER_ADMIN_USERNAME);
    const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.username, username));
    if (!exists) {
      const issue = passwordProblem(env.SUPER_ADMIN_PASSWORD);
      if (issue) throw new Error(`SUPER_ADMIN_PASSWORD: ${issue}`);
      await db.insert(users).values({
        fullName: env.SUPER_ADMIN_NAME ?? 'Super Admin', username,
        passwordHash: await hashPassword(env.SUPER_ADMIN_PASSWORD),
        role: 'SUPER_ADMIN', status: 'ACTIVE', approvedAt: new Date(), mustChangePassword: true,
      });
      console.log(`Super Admin "${username}" created. Change the password after first sign-in.`);
    } else {
      console.log(`Super Admin "${username}" already exists, left unchanged.`);
    }
  } else {
    console.warn('SUPER_ADMIN_USERNAME / SUPER_ADMIN_PASSWORD not set in .env, so no Super Admin was created.');
  }
}

// pathToFileURL makes this work on Windows paths (C:\...) as well as Mac/Linux.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seed();
  console.log('Seed complete');
  await pool.end();
}
