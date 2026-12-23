// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { NewProjectSheet } from '@/features/projects/new-project-sheet';
import { getDictionary, I18nProvider } from '@/shared/i18n';

const t = getDictionary('ko');

function Page() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(!open)}>
        여닫기
      </button>
      <NewProjectSheet open={open} onClose={() => {}} onCreated={() => {}} />
    </>
  );
}

it('시트를 닫았다 열어 같은 이름을 쓰면 새 id다', async () => {
  const ids: string[] = [];
  const cache = createTaskServerCache(
    'u1',
    {
      ...createOnlineOnlyTransport().transport,
      createProject: async ({ id }) => {
        ids.push(id);
        throw new TypeError('Failed to fetch');
      },
    },
    { realtime: false },
  );
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <TaskServerCacheProvider cache={cache}>
        <Page />
      </TaskServerCacheProvider>
    </I18nProvider>,
  );
  const press = async () => {
    const sent = ids.length + 1;
    fireEvent.change(await screen.findByLabelText(t.projectNew.nameLabel), { target: { value: '우유' } });
    fireEvent.click(await screen.findByRole('button', { name: t.projectNew.create }));
    await waitFor(() => expect(ids).toHaveLength(sent));
    await screen.findByText(t.common.error.unexpected);
  };
  const toggle = () => fireEvent.click(screen.getByText('여닫기'));
  await press();
  await press();
  expect(ids[1]).toBe(ids[0]);
  toggle();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  toggle();
  await press();
  expect(ids[2]).not.toBe(ids[0]);
  cleanup();
  await cache.dispose();
});
