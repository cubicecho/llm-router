import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'server',
          environment: 'node',
          // graphql has no exports map: Vite would load its ESM build while drizzle-graphql loads the CommonJS one,
          // and the two fail each other's instanceof checks.
          alias: [
            {
              find: /^graphql$/,
              replacement: fileURLToPath(new URL('./node_modules/graphql/index.js', import.meta.url)),
            },
          ],
          pool: 'threads',
          globals: true,
          // Booting PGlite takes seconds on a busy machine.
          testTimeout: 30_000,
          hookTimeout: 30_000,
          globalSetup: ['./server/src/db/__tests__/global-setup.ts'],
          sequence: { groupOrder: 0 },
          include: ['server/src/**/*.test.ts', 'shared/src/**/*.test.ts'],
        },
      },
      'app/vitest.config.ts',
      'app/vitest.stories.config.ts',
    ],
  },
});
