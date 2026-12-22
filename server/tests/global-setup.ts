import { execSync } from 'node:child_process';

// Fresh schema for every run: drop everything, migrate, seed.
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@localhost:5433/asher_reports_test';
  const env = {
    ...process.env, NODE_ENV: 'test', DATABASE_URL: url,
    JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123',
    SUPER_ADMIN_USERNAME: 'root', SUPER_ADMIN_PASSWORD: 'RootPass2026',
  };
  execSync(`psql "${url}" -q -c "drop schema public cascade; drop schema if exists drizzle cascade; create schema public;"`, { stdio: 'inherit' });
  execSync('npx tsx src/db/migrate.ts', { env, stdio: 'inherit' });
  execSync('npx tsx src/db/seed.ts', { env, stdio: 'inherit' });
}
