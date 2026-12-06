import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const panelTimers: Parameters<typeof vi.useFakeTimers>[0] = { toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] };
const nextMacrotask = () => new Promise((resolve) => setImmediate(resolve));

// #16: a findBy still waiting when its test ends (as when the test times out)
// must not run on in the next test, where it moved that test's fake clock and,
// with its own timeout gone with the old clock, never stopped.
describe('a findBy that outlives its test', () => {
  it('is still waiting when its test ends', () => {
    vi.useFakeTimers(panelTimers);
    render(<p>here</p>);
    void screen.findByText('never shown').catch(() => {});
  });

  it("leaves the next test's fake clock alone", async () => {
    vi.useFakeTimers(panelTimers);
    const start = Date.now();
    for (let i = 0; i < 20; i++) await nextMacrotask();
    expect(Date.now() - start).toBe(0);
  });
});
