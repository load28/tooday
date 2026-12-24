// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { APP_ERROR_CODES, type AppErrorCode } from '@tooday/shared';
import { TRPCClientError } from '@trpc/client';
import { type ReactNode, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, project, task } from '@/entities/task/offline.fixture';
import type { TaskTransport } from '@/entities/task/ports';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { NewProjectSheet } from '@/features/projects/new-project-sheet';
import { NewTaskScreen } from '@/features/tasks/new-task-screen';
import { NewTaskSheetStoreProvider } from '@/features/tasks/new-task-sheet-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { formatDuration } from '@/shared/time';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() }, state: { isLoading: false } }),
}));

const t = getDictionary('ko');
const savedProject = { ...project, id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b' };
const caches: TaskServerCache[] = [];

const rejected = (httpStatus: number, appCode: AppErrorCode) =>
  TRPCClientError.from({ error: { code: -32000, message: 'x', data: { code: 'x', httpStatus, appCode } } } as never);

function createServer() {
  const rows = new Map<string, { content: object; deleted: boolean }>();
  const sentIds: string[] = [];
  let nextFailure: 'lost' | 'rateLimited' | undefined;
  const save = async ({ id, ...content }: { id: string }, notFound: AppErrorCode) => {
    sentIds.push(id);
    const failure = nextFailure;
    nextFailure = undefined;
    if (failure === 'rateLimited') throw rejected(429, APP_ERROR_CODES.RATE_LIMITED);
    const row = rows.get(id);
    if (row?.deleted) throw rejected(404, notFound);
    if (!row) rows.set(id, { content, deleted: false });
    if (failure === 'lost') throw new TypeError('Failed to fetch');
  };
  const transport: TaskTransport = {
    ...createOnlineOnlyTransport().transport,
    snapshot: async () => ({ tasks: [], projects: [savedProject], cursor: 1 }),
    create: async (input) => {
      await save(input, APP_ERROR_CODES.TASK_NOT_FOUND);
      return { task: { ...task, ...input } };
    },
    createProject: async (input) => {
      await save(input, APP_ERROR_CODES.PROJECT_NOT_FOUND);
      return { project: input, syncSeq: 2 };
    },
  };
  return {
    transport,
    sentIds,
    failNext: (failure: 'lost' | 'rateLimited') => {
      nextFailure = failure;
    },
    saved: () => [...rows.values()].filter((row) => !row.deleted).map((row) => row.content),
    deleteAll: () => {
      for (const row of rows.values()) row.deleted = true;
    },
  };
}

const type = async (label: string, value: string) => fireEvent.change(await screen.findByLabelText(label), { target: { value } });
const sheetClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const openSheet = async (row: string) => {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${row}`) }));
  return screen.findByRole('dialog');
};
const applySchedule = async () => {
  fireEvent.click(await screen.findByRole('button', { name: t.schedule.apply }));
  await sheetClosed();
};

type Form = {
  name: string;
  ui: (open: boolean) => ReactNode;
  label: string;
  submit: string;
  content: object;
  edits: { field: string; edit: () => Promise<unknown>; change: object }[];
};

const forms: Form[] = [
  {
    name: '새 태스크',
    ui: (open) =>
      open ? (
        <NewTaskSheetStoreProvider>
          <NewTaskScreen renderNewProjectSheet={() => null} />
        </NewTaskSheetStoreProvider>
      ) : null,
    label: t.taskNew.titlePlaceholder,
    submit: t.taskNew.create,
    content: { title: '우유', projectId: null, date: '2026-09-16', startAt: '09:00', durationMin: 30 },
    edits: [
      { field: '제목', edit: () => type(t.taskNew.titlePlaceholder, '빵'), change: { title: '빵' } },
      {
        field: '프로젝트',
        edit: async () => {
          await openSheet(t.taskNew.project);
          fireEvent.click(await screen.findByRole('button', { name: savedProject.name }));
          await sheetClosed();
        },
        change: { projectId: savedProject.id },
      },
      {
        field: '시작 시각',
        edit: async () => {
          const sheet = await openSheet(t.taskNew.time);
          fireEvent.change(sheet.querySelector('input[type="time"]') as HTMLInputElement, { target: { value: '10:00' } });
          await applySchedule();
        },
        change: { startAt: '10:00' },
      },
      {
        field: '기간',
        edit: async () => {
          await openSheet(t.taskNew.time);
          fireEvent.click(await screen.findByText(formatDuration(t, 60)));
          await applySchedule();
        },
        change: { durationMin: 60 },
      },
    ],
  },
  {
    name: '새 프로젝트',
    ui: (open) => <NewProjectSheet open={open} onClose={() => {}} onCreated={() => {}} />,
    label: t.projectNew.nameLabel,
    submit: t.projectNew.create,
    content: { name: '우유', color: 'blue' },
    edits: [
      { field: '이름', edit: () => type(t.projectNew.nameLabel, '빵'), change: { name: '빵' } },
      {
        field: '색',
        edit: async () => fireEvent.click(await screen.findByLabelText(t.projectNew.color.mint)),
        change: { color: 'mint' },
      },
    ],
  },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 8, 16, 12) });
});

afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe.each(forms)('$name: 서버는 만들었는데 답을 잃은 뒤 (T277)', ({ ui, label, submit, content, edits }) => {
  function setup() {
    const server = createServer();
    const cache = createTaskServerCache('u1', server.transport, { realtime: false });
    caches.push(cache);
    const view = (open: boolean) => (
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <TaskServerCacheProvider cache={cache}>
          <Suspense fallback={null}>{ui(open)}</Suspense>
        </TaskServerCacheProvider>
      </I18nProvider>
    );
    const { rerender } = render(view(true));
    const closeAndReopen = async () => {
      rerender(view(false));
      await waitFor(() => expect(screen.queryByLabelText(label)).toBeNull());
      rerender(view(true));
    };
    const write = (value: string) => type(label, value);
    const button = () => screen.findByRole('button', { name: submit });
    const finished = async (sent: number) => {
      await waitFor(() => expect(server.sentIds).toHaveLength(sent));
      await waitFor(async () => expect((await button()).getAttribute('data-loading')).toBeNull());
    };
    const press = async () => {
      const sent = server.sentIds.length + 1;
      fireEvent.click(await button());
      await finished(sent);
    };
    const pressAndFail = async () => {
      await press();
      await screen.findByText(t.common.error.unexpected);
    };
    const pressAndSucceed = async () => {
      await press();
      expect(screen.queryByText(t.common.error.unexpected)).toBeNull();
    };
    const loseAnswer = async () => {
      server.failNext('lost');
      await write('우유');
      await pressAndFail();
    };
    return { server, closeAndReopen, write, button, finished, pressAndFail, pressAndSucceed, loseAnswer };
  }

  it('그대로 다시 누르면 하나만 남는다', async () => {
    const { server, loseAnswer, pressAndSucceed } = setup();
    await loseAnswer();
    await pressAndSucceed();
    expect(server.saved()).toEqual([content]);
  });

  it('앞뒤 공백만 바꿔 다시 누르면 하나만 남는다', async () => {
    const { server, write, loseAnswer, pressAndSucceed } = setup();
    await loseAnswer();
    await write('  우유 ');
    await pressAndSucceed();
    expect(server.saved()).toEqual([content]);
  });

  it.each(edits)('$field 하나만 고쳐서 누르면 고친 것을 새로 만든다', async ({ edit, change }) => {
    const { server, loseAnswer, pressAndSucceed } = setup();
    await loseAnswer();
    await edit();
    await pressAndSucceed();
    expect(server.saved()).toEqual([content, { ...content, ...change }]);
  });

  it('그 사이 지워졌으면 오류로 알리고, 또 눌러야 새로 만든다', async () => {
    const { server, loseAnswer, pressAndFail, pressAndSucceed } = setup();
    await loseAnswer();
    server.deleteAll();
    await pressAndFail();
    expect(server.saved()).toEqual([]);
    await pressAndSucceed();
    expect(server.saved()).toEqual([content]);
  });

  it('다시 누른 것이 요청 한도로 거절돼도, 또 누르면 하나만 남는다', async () => {
    const { server, loseAnswer, pressAndFail, pressAndSucceed } = setup();
    await loseAnswer();
    server.failNext('rateLimited');
    await pressAndFail();
    await pressAndSucceed();
    expect(server.saved()).toEqual([content]);
  });

  it('닫았다 다시 열어 같은 내용을 쓰면 하나 더 만든다', async () => {
    const { server, closeAndReopen, write, loseAnswer, pressAndSucceed } = setup();
    await loseAnswer();
    await closeAndReopen();
    await write('우유');
    await pressAndSucceed();
    expect(server.saved()).toEqual([content, content]);
  });

  it('성공한 뒤 같은 내용으로 또 누르면 하나 더 만든다', async () => {
    const { server, write, pressAndSucceed } = setup();
    await write('우유');
    await pressAndSucceed();
    await write('우유');
    await pressAndSucceed();
    expect(server.saved()).toEqual([content, content]);
  });

  it('빠르게 두 번 누르면 한 번만 보낸다', async () => {
    const { server, write, button, finished } = setup();
    await write('우유');
    const target = await button();
    fireEvent.click(target);
    fireEvent.click(target);
    await finished(1);
    expect(server.sentIds).toHaveLength(1);
    expect(server.saved()).toEqual([content]);
  });
});
