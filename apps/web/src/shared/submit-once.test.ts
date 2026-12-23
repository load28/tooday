import { APP_ERROR_CODES, type AppErrorCode, type CreateTaskRequest } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { describe, expect, it } from 'vitest';
import { createSubmitOnce } from '@/shared/submit-once';

const { TASK_NOT_FOUND, PROJECT_NOT_FOUND } = APP_ERROR_CODES;
const milk: CreateTaskRequest = { title: '우유', projectId: null, date: '2026-09-16', startAt: '09:00', durationMin: 30 };
const bread = { ...milk, title: '빵' };
const lost = new TypeError('Failed to fetch');
const rejected = (httpStatus: number, appCode?: AppErrorCode) =>
  TRPCClientError.from({ error: { code: -32000, message: 'x', data: { code: 'x', httpStatus, appCode } } } as never);

function setup(spentIdCode: AppErrorCode = TASK_NOT_FOUND) {
  const submitOnce = createSubmitOnce(spentIdCode);
  const press = async (content: CreateTaskRequest, failure?: unknown) => {
    let sentId = '';
    const sending = submitOnce(content, async ({ id, ...rest }) => {
      expect(rest).toEqual(content);
      sentId = id;
      if (failure !== undefined) throw failure;
      return '답';
    });
    if (failure === undefined) expect(await sending).toBe('답');
    else await expect(sending).rejects.toBe(failure);
    return sentId;
  };
  return { submitOnce, press };
}

describe('createSubmitOnce', () => {
  it('답을 잃은 내용을 다시 보내면 같은 id다', async () => {
    const { press } = setup();
    const first = await press(milk, lost);
    expect(await press({ ...milk }, lost)).toBe(first);
    expect(await press({ ...milk })).toBe(first);
  });

  it.each([{ title: '빵' }, { projectId: 'p1' }, { date: '2026-09-17' }, { startAt: '10:00' }, { durationMin: 60 }])(
    '%j 하나만 달라도 다른 id이고, 처음 내용으로 돌아오면 처음 id다',
    async (edit) => {
      const { press } = setup();
      const edited = { ...milk, ...edit };
      const first = await press(milk, lost);
      const second = await press(edited, lost);
      expect(second).not.toBe(first);
      expect(await press(milk, lost)).toBe(first);
      expect(await press(edited, lost)).toBe(second);
    },
  );

  it('성공한 뒤 같은 내용은 새 id이고, 다른 내용의 id는 그대로다', async () => {
    const { press } = setup();
    const first = await press(milk, lost);
    const other = await press(bread, lost);
    expect(await press(milk)).toBe(first);
    expect(await press(milk)).not.toBe(first);
    expect(await press(bread)).toBe(other);
  });

  describe.each([TASK_NOT_FOUND, PROJECT_NOT_FOUND])('id를 더 쓸 수 없다는 코드가 %s일 때', (spentIdCode) => {
    it('그 답을 받으면 다음은 새 id다', async () => {
      const { press } = setup(spentIdCode);
      const first = await press(milk, lost);
      expect(await press(milk, rejected(404, spentIdCode))).toBe(first);
      expect(await press(milk)).not.toBe(first);
    });

    it.each(Object.values(APP_ERROR_CODES).filter((code) => code !== spentIdCode))('%s: id를 버리지 않는다', async (code) => {
      const { press } = setup(spentIdCode);
      const first = await press(milk, rejected(400, code));
      expect(await press(milk)).toBe(first);
    });

    it.each([
      { name: '응답이 없는 요청', failure: TRPCClientError.from(lost) },
      { name: '중단', failure: new DOMException('중단', 'AbortError') },
      ...[400, 401, 404, 409, 422, 429, 500, 502, 503].map((status) => ({
        name: `코드 없는 ${status}`,
        failure: rejected(status),
      })),
    ])('$name: id를 버리지 않는다', async ({ failure }) => {
      const { press } = setup(spentIdCode);
      const first = await press(milk, failure);
      expect(await press(milk)).toBe(first);
    });
  });

  it('겹쳐 보낸 같은 내용은 같은 id이고, 늦게 끝난 앞 요청이 뒤의 새 id를 버리지 않는다', async () => {
    const { submitOnce, press } = setup();
    const slow = Promise.withResolvers<void>();
    let slowId = '';
    const finishing = submitOnce(milk, ({ id }) => {
      slowId = id;
      return slow.promise;
    });
    expect(await press(milk)).toBe(slowId);
    const next = await press(milk, lost);
    expect(next).not.toBe(slowId);
    slow.resolve();
    await finishing;
    expect(await press(milk)).toBe(next);
  });

  it('폼이 다르면 같은 내용도 다른 id다', async () => {
    expect(await setup().press(milk, lost)).not.toBe(await setup().press(milk, lost));
  });
});
