// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSheet, ScheduleSheet } from '@/features/tasks/task-fields';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { formatDuration } from '@/shared/time';

const t = getDictionary('ko');
const projects: Project[] = [
  { id: 'p1', name: '운동', color: 'mint' },
  { id: 'p2', name: '독서', color: 'violet' },
];

function renderProjectSheet(projectId: string | null, action?: { label: string; onClick: () => void }) {
  const onSelect = vi.fn();
  render(
    <I18nProvider value={{ locale: 'ko', dictionary: t }}>
      <ProjectSheet
        open
        onClose={() => {}}
        title="프로젝트 선택"
        projects={projects}
        projectId={projectId}
        onSelect={onSelect}
        action={action}
      />
    </I18nProvider>,
  );
  return { onSelect };
}

const option = (name: string) => screen.findByRole('button', { name });
const isChecked = (button: HTMLElement) => button.querySelector('.lucide-check') !== null;

afterEach(cleanup);

describe('ProjectSheet', () => {
  it('projectId가 null이면 프로젝트 없음에 체크하고, 고른 값을 projectId로 돌려준다', async () => {
    const { onSelect } = renderProjectSheet(null);
    expect(isChecked(await option(t.common.noProject))).toBe(true);
    expect(isChecked(await option('운동'))).toBe(false);

    fireEvent.click(await option('독서'));
    fireEvent.click(await option(t.common.noProject));
    expect(onSelect.mock.calls).toEqual([['p2'], [null]]);
  });

  it('projectId가 있으면 그 프로젝트에 체크한다', async () => {
    renderProjectSheet('p1');
    expect(isChecked(await option('운동'))).toBe(true);
    expect(isChecked(await option(t.common.noProject))).toBe(false);
  });

  it('보조 액션을 옵션 아래에 그대로 전달한다', async () => {
    const onClick = vi.fn();
    const { onSelect } = renderProjectSheet(null, { label: '새 프로젝트', onClick });
    fireEvent.click(await option('새 프로젝트'));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('ScheduleSheet', () => {
  function renderSchedule() {
    const onApply = vi.fn();
    const onClose = vi.fn();
    const ui = (props: { open?: boolean; startAt?: string; durationMin?: number }) => (
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <ScheduleSheet open startAt="09:00" durationMin={30} onClose={onClose} onApply={onApply} {...props} />
      </I18nProvider>
    );
    const { rerender } = render(ui({}));
    return { onApply, onClose, show: (props: Parameters<typeof ui>[0]) => rerender(ui(props)) };
  }
  const startAt = async () => (await screen.findByRole('dialog')).querySelector('input[type="time"]') as HTMLInputElement;
  const setStartAt = async (value: string) => fireEvent.change(await startAt(), { target: { value } });
  const duration = (min: number) => screen.getByRole('radio', { name: formatDuration(t, min) });
  const pick = async (min: number) => {
    fireEvent.click(duration(min));
    await waitFor(() => expect(duration(min).getAttribute('data-state')).toBe('on'));
  };
  const applyButton = () => screen.getByRole<HTMLButtonElement>('button', { name: t.schedule.apply });

  it('시작 시각이 비어 있는 동안은 적용할 수 없고, 다시 채우면 그 시각으로 적용한다', async () => {
    const { onApply } = renderSchedule();
    await setStartAt('');
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(applyButton());
    expect(onApply).not.toHaveBeenCalled();

    await setStartAt('10:15');
    fireEvent.click(applyButton());
    expect(onApply.mock.calls).toEqual([[{ startAt: '10:15' }]]);
  });

  it('손대지 않은 칸은 열어 둔 사이 바뀐 값을 보이고, 고친 칸만 적용한다 (T392)', async () => {
    const { onApply, show } = renderSchedule();
    await setStartAt('10:15');
    show({ durationMin: 90 });
    await waitFor(() => expect(duration(90).getAttribute('data-state')).toBe('on'));
    expect((await startAt()).value).toBe('10:15');
    fireEvent.click(applyButton());
    expect(onApply.mock.calls).toEqual([[{ startAt: '10:15' }]]);

    show({ startAt: '08:00', durationMin: 90 });
    await pick(45);
    fireEvent.click(applyButton());
    expect(onApply.mock.calls[1]).toEqual([{ startAt: '10:15', durationMin: 45 }]);
  });

  it('직접 고른 칸은 그사이 바뀐 값보다 앞선다 (T392)', async () => {
    const { onApply, show } = renderSchedule();
    await startAt();
    await pick(60);
    show({ durationMin: 90 });
    expect(duration(60).getAttribute('data-state')).toBe('on');
    fireEvent.click(applyButton());
    expect(onApply.mock.calls).toEqual([[{ durationMin: 60 }]]);
  });

  it('바뀐 것이 없으면 적용하지 않고 닫는다 (T392)', async () => {
    const { onApply, onClose } = renderSchedule();
    await setStartAt('10:15');
    await setStartAt('09:00');
    fireEvent.click(applyButton());
    expect(onApply).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('적용하지 않고 닫은 값은 다시 열 때 남지 않는다 (T392)', async () => {
    const { onApply, show } = renderSchedule();
    await setStartAt('10:15');
    show({ open: false });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    show({ open: true, startAt: '08:00' });
    expect((await startAt()).value).toBe('08:00');
    await pick(60);
    fireEvent.click(applyButton());
    expect(onApply.mock.calls).toEqual([[{ durationMin: 60 }]]);
  });
});
