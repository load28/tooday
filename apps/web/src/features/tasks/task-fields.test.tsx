// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Project } from '@tooday/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectSheet } from '@/features/tasks/task-fields';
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
