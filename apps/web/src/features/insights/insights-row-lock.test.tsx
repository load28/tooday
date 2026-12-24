// @vitest-environment jsdom
import { focusManager, onlineManager } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Task, TaskChange } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { emptyInsights } from '@/entities/task/insights.fixture';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { InsightsScreen } from '@/features/insights/insights-screen';
import { InsightsScreenStoreProvider } from '@/features/insights/insights-screen-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => () => {} }));

const NOW = new Date(2026, 8, 16, 12).getTime();
const TODAY = '2026-09-16';
const RETRY_CAP_MS = 30_000;
const report: Task = { ...task, id: 'report', title: '보고서', date: '2026-09-01' };
const call: Task = { ...task, id: 'call', title: '전화', date: '2026-09-02' };
const step = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function buttonsOf({ title }: Task): HTMLButtonElement[] {
  const row = screen.queryAllByRole('listitem').find((item) => within(item).queryByText(title));
  return row ? within(row).getAllByRole<HTMLButtonElement>('button', { name: /오늘로|완료로 표시/ }) : [];
}
const lockOf = (row: Task) => buttonsOf(row).map((button) => button.disabled);
const LOCKED = [true, true];
const OPEN = [false, false];
const GONE: boolean[] = [];

async function open() {
  const { transport } = createOnlineOnlyTransport();
  const rows = new Map([report, call].map((row) => [row.id, row]));
  const changes: TaskChange[] = [];
  const server = { insightsHealthy: true, insightsMs: 0, saveMs: 0, losesAnswer: false };
  const put = (id: string, patch: Partial<Task>, deleted = false) => {
    const row = rows.get(id) as Task;
    const saved: Task = { ...row, ...patch, version: row.version + 1 };
    rows.set(id, saved);
    if (deleted) rows.delete(id);
    changes.push({ ...saved, deleted, syncSeq: changes.length + 2 });
    return saved;
  };
  const save = transport.update;
  transport.update = async (input, signal) => {
    if (server.saveMs) await new Promise((resolve) => setTimeout(resolve, server.saveMs));
    await save(input, signal);
    const saved = put(input.id, input.patch);
    if (server.losesAnswer) throw new Error('502');
    return { task: saved };
  };
  transport.changes = async ({ cursor }) => ({
    tasks: changes.filter(({ syncSeq }) => syncSeq > cursor),
    projects: [],
    cursor: changes.length + 1,
    hasMore: false,
  });
  transport.insights = async (input) => {
    if (!server.insightsHealthy) throw new Error('503');
    const tasks = [...rows.values()].filter((row) => row.status !== 'done' && row.date < TODAY);
    if (server.insightsMs) await new Promise((resolve) => setTimeout(resolve, server.insightsMs));
    return { ...emptyInsights(input), overdue: { count: tasks.length, tasks } };
  };
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  const enter = async () => {
    render(
      <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>
        <TaskServerCacheProvider cache={cache}>
          <InsightsScreenStoreProvider>
            <Suspense fallback={null}>
              <InsightsScreen today="2026-09-16" />
            </Suspense>
          </InsightsScreenStoreProvider>
        </TaskServerCacheProvider>
      </I18nProvider>,
    );
    await step(50);
    await step(50);
  };
  const complete = async (row: Task) => {
    const button = buttonsOf(row).find(({ textContent }) => !textContent?.includes('오늘로'));
    fireEvent.click(button as HTMLButtonElement);
    await step(100);
  };
  await enter();
  const pull = () => act(() => cache.pull());
  return { cache, server, put, pull, enter, complete };
}

type Opened = Awaited<ReturnType<typeof open>>;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(Math, 'random').mockReturnValue(1);
});
afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('바뀌었지만 집계를 아직 다시 읽지 못한 행', () => {
  it.each([
    { away: '그대로 기다려도', goAndReturn: () => step(60_000) },
    {
      away: '창을 가렸다 돌아와도',
      goAndReturn: async () => {
        act(() => focusManager.setFocused(false));
        await step(60_000);
        act(() => focusManager.setFocused(true));
      },
    },
    {
      away: '연결이 끊겼다 돌아와도',
      goAndReturn: async () => {
        act(() => onlineManager.setOnline(false));
        await step(60_000);
        act(() => onlineManager.setOnline(true));
      },
    },
    {
      away: '다른 화면에 다녀와도',
      goAndReturn: async (enter: () => Promise<void>) => {
        cleanup();
        await step(1000);
        await enter();
      },
    },
    {
      away: '기간을 바꿨다 돌아와도',
      goAndReturn: async () => {
        fireEvent.click(screen.getByRole('button', { name: '7일' }));
        await step(1000);
        fireEvent.click(screen.getByRole('button', { name: '28일' }));
      },
    },
  ])('$away 잠겨 있고, 새 집계가 오면 사라진다', async ({ goAndReturn }) => {
    const { cache, server, enter, complete } = await open();
    expect(lockOf(report)).toEqual(OPEN);
    server.insightsHealthy = false;
    await complete(report);
    expect(lockOf(report)).toEqual(LOCKED);
    await goAndReturn(enter);
    await step(100);
    expect(lockOf(report)).toEqual(LOCKED);
    await step(RETRY_CAP_MS);
    expect(lockOf(report)).toEqual(LOCKED);
    server.insightsHealthy = true;
    await step(RETRY_CAP_MS);
    expect(lockOf(report)).toEqual(GONE);
    expect(lockOf(call)).toEqual(OPEN);
    await cache.dispose();
  });

  it('저장의 답이 오기 전에 나갔다 돌아오면, 답이 온 때부터 잠긴다', async () => {
    const { cache, server, enter, complete } = await open();
    server.insightsHealthy = false;
    server.saveMs = 5000;
    await complete(report);
    cleanup();
    await enter();
    await step(5000);
    expect(lockOf(report)).toEqual(LOCKED);
    expect(lockOf(call)).toEqual(OPEN);
    await cache.dispose();
  });

  it('저장한 행만 잠그고, 이어서 다른 행을 저장해도 앞의 행을 잠근 채 둔다', async () => {
    const { cache, server, complete } = await open();
    server.insightsHealthy = false;
    await complete(report);
    expect(lockOf(call)).toEqual(OPEN);
    await complete(call);
    expect(lockOf(report)).toEqual(LOCKED);
    expect(lockOf(call)).toEqual(LOCKED);
    await cache.dispose();
  });

  it('집계를 읽는 중에 다른 행을 저장하면, 둘 다 담은 집계가 올 때까지 둘 다 잠겨 있다', async () => {
    const { cache, server, complete } = await open();
    server.insightsMs = 1000;
    await complete(report);
    await complete(call);
    await step(1000);
    expect(lockOf(report)).toEqual(LOCKED);
    expect(lockOf(call)).toEqual(LOCKED);
    await step(1000);
    expect(lockOf(report)).toEqual(GONE);
    expect(lockOf(call)).toEqual(GONE);
    await cache.dispose();
  });

  it('저장한 뒤에도 밀린 일로 남는 행은 새 집계가 오면 다시 열린다', async () => {
    const { cache, server } = await open();
    server.insightsHealthy = false;
    const saving = cache.commands.setTaskStatus({ taskId: 'report', status: 'doing', task: report });
    await step(100);
    await saving;
    expect(lockOf(report)).toEqual(LOCKED);
    server.insightsHealthy = true;
    await step(RETRY_CAP_MS);
    expect(lockOf(report)).toEqual(OPEN);
    await cache.dispose();
  });

  it.each([
    { change: '다른 기기가 완료한', make: async ({ put }: Opened) => void put('report', { status: 'done' }) },
    { change: '다른 기기가 지운', make: async ({ put }: Opened) => void put('report', {}, true) },
    {
      change: '완료를 저장했지만 답을 잃은',
      make: async ({ server, complete }: Opened) => {
        server.losesAnswer = true;
        await complete(report);
      },
    },
  ])('$change 행은 델타가 오면 잠기고, 새 집계가 오면 사라진다', async ({ make }) => {
    const opened = await open();
    const { cache, server, pull } = opened;
    server.insightsHealthy = false;
    await make(opened);
    await pull();
    expect(lockOf(report)).toEqual(LOCKED);
    expect(lockOf(call)).toEqual(OPEN);
    server.insightsHealthy = true;
    await step(RETRY_CAP_MS);
    expect(lockOf(report)).toEqual(GONE);
    expect(lockOf(call)).toEqual(OPEN);
    await cache.dispose();
  });

  it('한 델타에 온 여러 변경의 행을 모두 잠근다', async () => {
    const { cache, server, put, pull } = await open();
    server.insightsHealthy = false;
    put('report', { status: 'done' });
    put('call', { status: 'done' });
    await pull();
    expect(lockOf(report)).toEqual(LOCKED);
    expect(lockOf(call)).toEqual(LOCKED);
    await cache.dispose();
  });

  it('저장이 실패한 행은 잠그지 않는다', async () => {
    const { cache, server, complete } = await open();
    server.insightsHealthy = false;
    act(() => onlineManager.setOnline(false));
    await complete(report);
    expect(lockOf(report)).toEqual(OPEN);
    await cache.dispose();
  });
});
