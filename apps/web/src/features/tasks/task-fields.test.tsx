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
  it('시작 시각이 비어 있는 동안은 적용할 수 없고, 다시 채우면 그 시각으로 적용한다', async () => {
    const onApply = vi.fn();
    render(
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <ScheduleSheet open onClose={() => {}} startAt="09:00" durationMin={30} onApply={onApply} />
      </I18nProvider>,
    );
    const startAt = (await screen.findByRole('dialog')).querySelector('input[type="time"]') as HTMLInputElement;
    const applyButton = screen.getByRole<HTMLButtonElement>('button', { name: t.schedule.apply });

    fireEvent.change(startAt, { target: { value: '' } });
    expect(applyButton.disabled).toBe(true);
    fireEvent.click(applyButton);
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.change(startAt, { target: { value: '10:15' } });
    fireEvent.click(applyButton);
    expect(onApply.mock.calls).toEqual([[{ startAt: '10:15' }]]);
  });

  const inputOf = (sheet: HTMLElement) => sheet.querySelector('input[type="time"]') as HTMLInputElement;
  const chosenDuration = () => screen.getByRole('radio', { checked: true }).textContent;

  function renderSheet(initial: { open?: boolean; startAt: string; durationMin: number }) {
    const onApply = vi.fn();
    const sheet = ({ open = true, ...schedule }: typeof initial) => (
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <ScheduleSheet open={open} onClose={() => {}} {...schedule} onApply={onApply} />
      </I18nProvider>
    );
    const { rerender } = render(sheet(initial));
    return { onApply, change: (next: typeof initial) => rerender(sheet(next)) };
  }

  it('바꾼 칸만 돌려준다. 바꾸지 않은 칸은 열어 둔 사이에도 지금 값을 보인다 (T392)', async () => {
    const { onApply, change } = renderSheet({ open: false, startAt: '09:00', durationMin: 30 });
    change({ startAt: '09:00', durationMin: 60 });
    const sheet = await screen.findByRole('dialog');
    expect(chosenDuration()).toBe(formatDuration(t, 60));
    fireEvent.change(inputOf(sheet), { target: { value: '11:00' } });
    change({ startAt: '09:30', durationMin: 90 });
    expect(inputOf(sheet).value).toBe('11:00');
    expect(chosenDuration()).toBe(formatDuration(t, 90));
    fireEvent.click(screen.getByRole('button', { name: t.schedule.apply }));
    expect(onApply.mock.calls).toEqual([[{ startAt: '11:00' }]]);
  });

  it('적용하지 않고 닫은 값은 다시 열 때 남지 않는다 (T392)', async () => {
    const { change } = renderSheet({ startAt: '09:00', durationMin: 30 });
    fireEvent.change(inputOf(await screen.findByRole('dialog')), { target: { value: '11:00' } });
    change({ open: false, startAt: '09:00', durationMin: 30 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    change({ startAt: '09:00', durationMin: 30 });
    expect(inputOf(await screen.findByRole('dialog')).value).toBe('09:00');
  });
});
