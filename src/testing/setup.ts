import '@testing-library/jest-dom/vitest';
import { AsyncLocalStorage } from 'node:async_hooks';
import { cleanup, configure, getConfig } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Testing Library advances fake timers while it waits (findBy*, waitFor) only
// when it sees a `jest` global; point it at Vitest's clock.
Object.assign(globalThis, { jest: { advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms) } });

// A waitFor under fake timers loops until its own timeout timer fires. When its
// test times out, that timer dies with the test's clock, and the loop runs on in
// the next test: it advances that test's clock and starves the worker, so the
// whole run hangs (#16). Each waitFor remembers the test that started it and
// stops for good once that test is over.
let currentTest = 0;
const startedBy = new AsyncLocalStorage<number>();
const { asyncWrapper, unstable_advanceTimersWrapper: advanceTimers } = getConfig();
configure({
  asyncWrapper: (cb) => startedBy.run(currentTest, () => asyncWrapper(cb)),
  unstable_advanceTimersWrapper: (cb) => {
    const test = startedBy.getStore();
    return test === undefined || test === currentTest ? advanceTimers(cb) : new Promise(() => {});
  },
});

afterEach(() => {
  currentTest++;
  cleanup();
  vi.useRealTimers();
});
