import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/testing/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // The panel tests render 300–1,240 rows; 5 s was too tight when several worktrees ran gates at once.
    testTimeout: 15_000,
    // Leave cores free for parallel worktrees.
    maxWorkers: '50%',
  },
});
