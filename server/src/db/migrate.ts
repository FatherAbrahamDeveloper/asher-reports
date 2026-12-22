import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, pool } from './client.js';

// Works from src/ (tsx) and dist/src/ (compiled): looks for the drizzle folder next to package.json.
const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [path.resolve(here, '../../drizzle'), path.resolve(here, '../../../drizzle')];
const fs = await import('node:fs');
const migrationsFolder = candidates.find((p) => fs.existsSync(p));
if (!migrationsFolder) throw new Error('drizzle migrations folder not found');

await migrate(db, { migrationsFolder });
console.log('Migrations applied');
await pool.end();
