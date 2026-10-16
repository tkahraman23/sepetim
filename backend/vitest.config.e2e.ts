import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

const result = config({ path: '.env.test', override: true });

if (result.error) {
  throw result.error;
}

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl || new URL(databaseUrl).pathname !== '/sepetim_test') {
  throw new Error('E2E testleri için veritabanı sepetim_test olmalı.');
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    fileParallelism: false,
    env: {
      DATABASE_URL: databaseUrl,
    },
  },
});
