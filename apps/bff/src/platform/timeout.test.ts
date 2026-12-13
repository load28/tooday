import { describe, expect, it, mock } from 'bun:test';
import { rejectionOf } from '#bff/platform/testing';
import { withTimeout } from '#bff/platform/timeout';

describe('withTimeout', () => {
  it('상한 안에 끝나면 결과를 그대로 돌려준다', async () => {
    expect(await withTimeout(Promise.resolve('ok'), 1_000, () => new Error('timeout'))).toBe('ok');
  });

  it('상한 안에 실패하면 그 오류를 그대로 던진다', async () => {
    const failure = new Error('boom');
    await expect(withTimeout(Promise.reject(failure), 1_000, () => new Error('timeout'))).rejects.toBe(failure);
  });

  it('상한까지 끝나지 않으면 timeoutError가 만든 오류를 던진다', async () => {
    const timeout = new Error('timeout');
    expect(await rejectionOf(withTimeout(new Promise<never>(() => {}), 0, () => timeout))).toBe(timeout);
  });

  it('먼저 끝나면 타이머를 지워 상한 오류를 만들지 않는다', async () => {
    const timeoutError = mock(() => new Error('timeout'));
    await withTimeout(Promise.resolve('ok'), 1, timeoutError);
    await Bun.sleep(5);
    expect(timeoutError).not.toHaveBeenCalled();
  });

  it('실패로 먼저 끝나도 타이머를 지워 상한 오류를 만들지 않는다', async () => {
    const timeoutError = mock(() => new Error('timeout'));
    await expect(withTimeout(Promise.reject(new Error('boom')), 1, timeoutError)).rejects.toThrow('boom');
    await Bun.sleep(5);
    expect(timeoutError).not.toHaveBeenCalled();
  });
});
