import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    fileParallelism: false,
    globalSetup: ['./tests/global-setup.ts'],
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres@localhost:5433/asher_reports_test',
      JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-123',
      CORS_ORIGINS: 'http://localhost:5173',
      SUPER_ADMIN_USERNAME: 'root',
      SUPER_ADMIN_PASSWORD: 'RootPass2026',
    },
  },
});
