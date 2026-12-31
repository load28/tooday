// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Project } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSheet, ScheduleSheet } from '@/features/tasks/task-fields';
import { getDictionary, I18nProvider } from '@/shared/i18n';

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
    expect(onApply.mock.calls).toEqual([['10:15', 30]]);
  });

  it('열 때마다 그때의 시각과 길이로 시작한다. 닫힌 사이 바뀐 길이를 옛 값으로 되돌려 보내지 않고, 적용하지 않은 값도 남기지 않는다 (T387)', async () => {
    const onApply = vi.fn();
    const sheet = (open: boolean, startAt: string, durationMin: number) => (
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <ScheduleSheet open={open} onClose={() => {}} startAt={startAt} durationMin={durationMin} onApply={onApply} />
      </I18nProvider>
    );
    const timeInput = async () => (await screen.findByRole('dialog')).querySelector('input[type="time"]') as HTMLInputElement;
    const { rerender } = render(sheet(false, '09:00', 30));
    rerender(sheet(false, '09:00', 90));
    rerender(sheet(true, '09:00', 90));
    fireEvent.change(await timeInput(), { target: { value: '11:00' } });
    fireEvent.click(screen.getByRole('button', { name: t.schedule.apply }));
    expect(onApply.mock.calls).toEqual([['11:00', 90]]);

    rerender(sheet(false, '09:00', 90));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    rerender(sheet(true, '09:30', 90));
    expect((await timeInput()).value).toBe('09:30');
  });

  it('열어 둔 사이 값이 바뀌어도 고르던 값을 지우지 않는다', async () => {
    const sheet = (durationMin: number) => (
      <I18nProvider value={{ locale: 'ko', dictionary: t }}>
        <ScheduleSheet open onClose={() => {}} startAt="09:00" durationMin={durationMin} onApply={() => {}} />
      </I18nProvider>
    );
    const { rerender } = render(sheet(30));
    const startAt = (await screen.findByRole('dialog')).querySelector('input[type="time"]') as HTMLInputElement;
    fireEvent.change(startAt, { target: { value: '11:00' } });
    rerender(sheet(90));
    expect(startAt.value).toBe('11:00');
  });
});
