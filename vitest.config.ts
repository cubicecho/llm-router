import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'server',
          environment: 'node',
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
