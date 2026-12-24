import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  expect(Math.random()).toBe(0.5);
});

it('restoreAllMocks', () => {
  vi.spyOn(Math, 'random').mockReturnValue(1);
  expect(Math.random()).toBe(1);
  vi.restoreAllMocks();
  expect(Math.random()).toBe(0.5);
});
it('mockRestore', () => {
  const spy = vi.spyOn(Math, 'random').mockReturnValue(1);
  spy.mockRestore();
  expect(Math.random()).toBe(0.5);
});
it('mockReset', () => {
  const spy = vi.spyOn(Math, 'random').mockReturnValue(1);
  spy.mockReset();
  expect(Math.random()).toBe(0.5);
  spy.mockRestore();
});
it('unstubAllGlobals', () => {
  vi.stubGlobal('Math', { ...Math, random: () => 1 });
  expect(Math.random()).toBe(1);
  vi.unstubAllGlobals();
  expect(Math.random()).toBe(0.5);
});
it('resetModules', async () => {
  vi.resetModules();
  const { fullJitterDelayMs } = await import('@/shared/backoff');
  expect(fullJitterDelayMs(0, { baseMs: 100, capMs: 1000 })).toBe(50);
});
it('fake timers', () => {
  vi.useFakeTimers();
  expect(Math.random()).toBe(0.5);
  vi.useRealTimers();
  expect(Math.random()).toBe(0.5);
});
