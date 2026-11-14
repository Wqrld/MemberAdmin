import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

// Tests read the same .env as `npm run dev`. Integration tests skip themselves
// when the database is unreachable, so `npm test` still works without Docker.
config({ path: '.env' });

export default defineConfig({
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'apps/*/tests/**/*.test.ts'],
    environment: 'node',
    // Integration tests share one database; running files in parallel would
    // have them tripping over each other's tenants.
    fileParallelism: false,
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      '@memberadmin/contracts': new URL('packages/contracts/src/index.ts', import.meta.url)
        .pathname,
      '@memberadmin/database': new URL('packages/database/src/index.ts', import.meta.url).pathname,
      '@memberadmin/core': new URL('packages/core/src/index.ts', import.meta.url).pathname,
    },
  },
});
