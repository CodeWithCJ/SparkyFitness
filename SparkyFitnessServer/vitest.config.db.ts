import { configDefaults, defineConfig } from 'vitest/config';
import baseConfig, {
  databaseTests,
  testBetterAuthSecret,
  testEncryptionKey,
} from './vitest.config.js';

// The tests that need a real PostgreSQL (`pnpm run test:db`).
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: [databaseTests],
    exclude: configDefaults.exclude,
    env: {
      SPARKY_FITNESS_API_ENCRYPTION_KEY: testEncryptionKey,
      BETTER_AUTH_SECRET: testBetterAuthSecret,
    },
    // One file at a time: the cleanup migration tests and other files' fixture
    // deletes lock the same tables and can deadlock.
    fileParallelism: false,
  },
});
