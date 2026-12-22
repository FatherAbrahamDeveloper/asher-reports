import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { env } from '../config/env.js';
import * as schema from './schema.js';

// Neon needs SSL; local Postgres usually doesn't. sslmode in the URL controls it.
export const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 5 });
export const db = drizzle(pool, { schema });
export type DB = typeof db;
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
