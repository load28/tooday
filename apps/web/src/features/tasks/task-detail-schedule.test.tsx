// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TaskPatch } from '@tooday/shared';
import { Suspense } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport, task } from '@/entities/task/offline.fixture';
import { createTaskServerCache, type TaskServerCache } from '@/entities/task/server-cache';
import { TaskDetailSheetStoreProvider } from '@/features/tasks/detail-sheet-store';
import { TaskDetailScreen } from '@/features/tasks/task-detail-screen';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { formatDuration } from '@/shared/time';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() }, state: { isLoading: false } }),
}));

const t = getDictionary('ko');
const caches: TaskServerCache[] = [];

async function openDetail() {
  let saved = task;
  const patches: TaskPatch[] = [];
  const save = (patch: TaskPatch) => {
    saved = { ...saved, ...patch, version: saved.version + 1 };
  };
  const { transport } = createOnlineOnlyTransport();
  transport.update = async ({ patch }) => {
    patches.push(patch);
    save(patch);
    return { task: saved };
  };
  transport.changes = async () => ({
    tasks: [{ ...saved, syncSeq: saved.version, deleted: false }],
    projects: [],
    cursor: saved.version,
    hasMore: false,
  });
  const cache = createTaskServerCache('u1', transport, { realtime: false });
  caches.push(cache);
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <TaskServerCacheProvider cache={cache}>
        <TaskDetailSheetStoreProvider>
          <Suspense fallback={null}>
            <TaskDetailScreen taskId={task.id} />
          </Suspense>
        </TaskDetailSheetStoreProvider>
      </TaskServerCacheProvider>
    </I18nProvider>,
  );
  const scheduleRow = await screen.findByRole('button', { name: new RegExp(`^${t.taskDetail.time}`) });
  return {
    patches,
    saved: () => saved,
    openSheet: async () => {
      fireEvent.click(scheduleRow);
      return screen.findByRole('dialog');
    },
    changeElsewhere: (patch: TaskPatch) =>
      act(async () => {
        save(patch);
        await cache.pull();
      }),
  };
}

async function applyStartAt(sheet: HTMLElement, startAt: string) {
  fireEvent.change(sheet.querySelector('input[type="time"]') as HTMLInputElement, { target: { value: startAt } });
  fireEvent.click(screen.getByRole('button', { name: t.schedule.apply }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

afterEach(async () => {
  cleanup();
  await Promise.all(caches.splice(0).map((cache) => cache.dispose()));
});

describe('상세에서 시각만 바꾸면 다른 기기가 바꾼 길이를 덮지 않는다 (T392)', () => {
  it('상세를 연 뒤 시트를 열기 전에 바뀐 길이', async () => {
    const { patches, saved, openSheet, changeElsewhere } = await openDetail();
    await changeElsewhere({ durationMin: 90 });
    await applyStartAt(await openSheet(), '11:00');
    expect(patches).toEqual([{ startAt: '11:00' }]);
    expect(saved()).toMatchObject({ startAt: '11:00', durationMin: 90 });
  });

  it('시트를 열어 둔 사이 바뀐 길이. 시트에도 바뀐 길이가 보인다', async () => {
    const { patches, saved, openSheet, changeElsewhere } = await openDetail();
    const sheet = await openSheet();
    await changeElsewhere({ durationMin: 90 });
    const chosen = screen.getByRole('radio', { name: formatDuration(t, 90) });
    await waitFor(() => expect(chosen.getAttribute('data-state')).toBe('on'));
    await applyStartAt(sheet, '11:00');
    expect(patches).toEqual([{ startAt: '11:00' }]);
    expect(saved()).toMatchObject({ startAt: '11:00', durationMin: 90 });
  });
});
