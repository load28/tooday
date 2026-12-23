import { describe, expect, it } from 'bun:test';
import { createThrottledWarn } from '#bff/platform/log-throttle';
import type { LogFields } from '#bff/platform/logging';
import { recordingLogger } from '#bff/platform/testing';

function throttled(intervalMs?: number) {
  const { lines, logger } = recordingLogger();
  const clock = { now: 0 };
  const warn = createThrottledWarn<'a' | 'b'>({
    logger,
    intervalMs,
    now: () => clock.now,
  });
  const at = (now: number, event: 'a' | 'b', fields: LogFields = { message: 'x' }) => {
    clock.now = now;
    warn(event, fields);
  };
  return { lines, at };
}

describe('createThrottledWarn', () => {
  it('첫 호출은 바로 남기고 suppressed는 0이다', () => {
    const { lines, at } = throttled();
    at(0, 'a');
    expect(lines).toEqual([{ level: 'warn', message: 'a', fields: { message: 'x', suppressed: 0 } }]);
  });

  it('같은 이름은 창 안에서 건너뛰고, 정확히 intervalMs 뒤에는 건너뛴 횟수와 함께 남긴다', () => {
    const { lines, at } = throttled();
    at(0, 'a');
    at(10_000, 'a');
    at(59_999, 'a');
    expect(lines).toHaveLength(1);
    at(60_000, 'a');
    expect(lines).toEqual([
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 0 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 2 } },
    ]);
  });

  it('이름마다 창과 건너뛴 횟수를 따로 센다 — 한 이름이 다른 이름을 가리지 않는다', () => {
    const { lines, at } = throttled();
    at(0, 'a');
    at(0, 'b');
    at(1, 'a');
    at(2, 'a');
    at(3, 'a');
    at(4, 'b');
    at(60_000, 'a');
    at(60_000, 'b');
    expect(lines).toEqual([
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 0 } },
      { level: 'warn', message: 'b', fields: { message: 'x', suppressed: 0 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 3 } },
      { level: 'warn', message: 'b', fields: { message: 'x', suppressed: 1 } },
    ]);
  });

  it('남긴 뒤 건너뛴 횟수는 0부터 다시 센다(누적하지 않는다)', () => {
    const { lines, at } = throttled();
    at(0, 'a');
    at(1, 'a');
    at(2, 'a');
    at(60_000, 'a');
    at(60_001, 'a');
    at(120_000, 'a');
    expect(lines).toEqual([
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 0 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 2 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 1 } },
    ]);
  });

  it('창은 마지막으로 남긴 시각부터 잰다 — 건너뛴 호출이 창을 늘리지 않는다', () => {
    const { lines, at } = throttled();
    for (const now of [0, 30_000, 60_000, 90_000, 120_000]) at(now, 'a');
    expect(lines).toEqual([
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 0 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 1 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 1 } },
    ]);
  });

  it('호출자가 넘긴 필드를 그대로 싣는다', () => {
    const { lines, at } = throttled();
    at(0, 'a', { op: 'read', message: 'm' });
    expect(lines).toEqual([{ level: 'warn', message: 'a', fields: { op: 'read', message: 'm', suppressed: 0 } }]);
  });

  it('호출자가 suppressed를 넘겨도 도구가 센 값이 실린다', () => {
    const { lines, at } = throttled();
    at(0, 'a', { message: 'm', suppressed: 99 });
    expect(lines).toEqual([{ level: 'warn', message: 'a', fields: { message: 'm', suppressed: 0 } }]);
  });

  it('intervalMs를 받으면 그 길이로 창을 잰다', () => {
    const { lines, at } = throttled(1_000);
    at(0, 'a');
    at(999, 'a');
    at(1_000, 'a');
    expect(lines).toEqual([
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 0 } },
      { level: 'warn', message: 'a', fields: { message: 'x', suppressed: 1 } },
    ]);
  });
});

describe('ThrottledWarn — 로그 필드 타입 (T195)', () => {
  it('JSON.stringify가 던지는 값과 unknown 레코드는 컴파일에서 거부한다', () => {
    const warn = createThrottledWarn<'a'>({ logger: { warn: () => {} } });
    const unknownRecord: Record<string, unknown> = { message: 'x' };
    // @ts-expect-error
    warn('a', { n: 1n });
    // @ts-expect-error
    warn('a', unknownRecord);
  });
});
