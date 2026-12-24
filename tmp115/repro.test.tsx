// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { Component, type ReactNode, Suspense } from 'react';
import { expect, it, vi } from 'vitest';
import { TaskServerCacheProvider } from '@/entities/task/context';
import { createOnlineOnlyTransport } from '@/entities/task/offline.fixture';
import { createTaskServerCache } from '@/entities/task/server-cache';
import { NewTaskScreen } from '@/features/tasks/new-task-screen';
import { NewTaskSheetStoreProvider } from '@/features/tasks/new-task-sheet-store';
import { getDictionary, I18nProvider } from '@/shared/i18n';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ history: { back: vi.fn() }, state: { isLoading: false } }),
}));
const t = getDictionary('ko');
class Boundary extends Component<{ children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() { return this.state.error ? <p>{`깨짐 ${this.state.error.name}: ${this.state.error.message}`}</p> : this.props.children; }
}
it('시각을 비우고 적용', async () => {
  const transport = { ...createOnlineOnlyTransport().transport, snapshot: async () => ({ tasks: [], projects: [], cursor: 1 }) };
  const cache = createTaskServerCache('u1', transport as never, { realtime: false });
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}><Boundary><TaskServerCacheProvider value={cache}><Suspense fallback={null}>
      <NewTaskSheetStoreProvider><NewTaskScreen renderNewProjectSheet={() => null} /></NewTaskSheetStoreProvider>
    </Suspense></TaskServerCacheProvider></Boundary></I18nProvider>,
  );
  fireEvent.change(await screen.findByLabelText(t.taskNew.titlePlaceholder), { target: { value: '우유' } });
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^${t.taskNew.time}`) }));
  const sheet = await screen.findByRole('dialog');
  fireEvent.change(sheet.querySelector('input[type="time"]') as HTMLInputElement, { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: t.schedule.apply }));
  await new Promise((r) => setTimeout(r, 200));
  console.log('@@', document.body.textContent?.slice(0, 300));
  expect(screen.queryByLabelText(t.taskNew.titlePlaceholder)).not.toBeNull();
});
