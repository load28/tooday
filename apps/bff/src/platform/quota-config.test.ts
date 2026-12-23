import { describe, expect, it } from 'bun:test';
import { loadConfig } from '#bff/platform/config';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';

describe('사용자별 쿼터 설정 (T051 C)', () => {
  it('기본값은 태스크 10,000 · 프로젝트 200이다', () => {
    expect(DEFAULT_USER_QUOTAS).toEqual({ tasksPerUser: 10_000, projectsPerUser: 200 });
    expect(loadConfig({}).quotas).toEqual(DEFAULT_USER_QUOTAS);
  });

  it('env로 바꿀 수 있다', () => {
    const config = loadConfig({ BFF_QUOTA_TASKS_PER_USER: '500', BFF_QUOTA_PROJECTS_PER_USER: '20' });
    expect(config.quotas).toEqual({ tasksPerUser: 500, projectsPerUser: 20 });
  });

  it('양의 정수가 아니면 기동 실패하고, 메시지에 값은 넣지 않는다', () => {
    for (const bad of ['0', '-1', '1.5', 'abc']) {
      expect(() => loadConfig({ BFF_QUOTA_TASKS_PER_USER: bad })).toThrow('BFF_QUOTA_TASKS_PER_USER');
    }
    try {
      loadConfig({ BFF_QUOTA_PROJECTS_PER_USER: 'secret-ish-value' });
    } catch (error) {
      expect(String(error)).not.toContain('secret-ish-value');
    }
  });
});
