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
    // Off a terminal the default reporter prints nothing until the run ends, so a
    // hung CI log points at the wrong place (#16); verbose shows how far it got.
    reporters: process.env.CI ? ['verbose'] : ['default'],
  },
});
