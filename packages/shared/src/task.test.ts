import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import {
  createProjectRequestSchema,
  createTaskRequestSchema,
  ID_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  projectDetailRequestSchema,
  SYNC_CHANGES_LIMIT_MAX,
  SYNC_CURSOR_MAX,
  syncChangesRequestSchema,
  TASK_DURATION_MAX_MIN,
  TASK_RANGE_MAX_DAYS,
  TASK_TITLE_MAX_LENGTH,
  taskIdRequestSchema,
  taskRangeRequestSchema,
  taskScopeSchema,
  updateTaskRequestSchema,
} from './index';

const ok = (schema: v.GenericSchema, input: unknown) => v.safeParse(schema, input).success;

const validTask = { title: 't', date: '2026-01-01', startAt: '09:00', durationMin: 30 };

describe('태스크 제목 상한', () => {
  it(`${TASK_TITLE_MAX_LENGTH}자는 통과하고 ${TASK_TITLE_MAX_LENGTH + 1}자는 거부한다 (생성)`, () => {
    expect(ok(createTaskRequestSchema, { ...validTask, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH) })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH + 1) })).toBe(false);
  });

  it('수정 patch의 제목에도 같은 상한이 걸린다', () => {
    const patch = (title: string) => ({ id: 'x', patch: { title } });
    expect(ok(updateTaskRequestSchema, patch('a'.repeat(TASK_TITLE_MAX_LENGTH)))).toBe(true);
    expect(ok(updateTaskRequestSchema, patch('a'.repeat(TASK_TITLE_MAX_LENGTH + 1)))).toBe(false);
  });

  it('trim 이후 길이로 판정한다 — 공백 패딩은 상한에 포함되지 않는다', () => {
    const padded = ` ${'a'.repeat(TASK_TITLE_MAX_LENGTH)} `;
    expect(ok(createTaskRequestSchema, { ...validTask, title: padded })).toBe(true);
  });

  it('빈 제목은 여전히 거부한다', () => {
    expect(ok(createTaskRequestSchema, { ...validTask, title: '   ' })).toBe(false);
  });
});

describe('프로젝트 이름 상한', () => {
  it(`${PROJECT_NAME_MAX_LENGTH}자는 통과하고 ${PROJECT_NAME_MAX_LENGTH + 1}자는 거부한다`, () => {
    expect(ok(createProjectRequestSchema, { name: 'a'.repeat(PROJECT_NAME_MAX_LENGTH), color: 'blue' })).toBe(true);
    expect(ok(createProjectRequestSchema, { name: 'a'.repeat(PROJECT_NAME_MAX_LENGTH + 1), color: 'blue' })).toBe(false);
  });
});

describe('id 상한', () => {
  const id = (n: number) => 'a'.repeat(n);

  it('태스크 id (단건 조회·삭제)', () => {
    expect(ok(taskIdRequestSchema, { id: id(ID_MAX_LENGTH) })).toBe(true);
    expect(ok(taskIdRequestSchema, { id: id(ID_MAX_LENGTH + 1) })).toBe(false);
  });

  it('수정 요청의 id', () => {
    const patch = { durationMin: 10 };
    expect(ok(updateTaskRequestSchema, { id: id(ID_MAX_LENGTH), patch })).toBe(true);
    expect(ok(updateTaskRequestSchema, { id: id(ID_MAX_LENGTH + 1), patch })).toBe(false);
  });

  it('생성·수정의 projectId', () => {
    expect(ok(createTaskRequestSchema, { ...validTask, projectId: id(ID_MAX_LENGTH) })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, projectId: id(ID_MAX_LENGTH + 1) })).toBe(false);
    expect(ok(createTaskRequestSchema, { ...validTask, projectId: null })).toBe(true);
    expect(ok(updateTaskRequestSchema, { id: 'x', patch: { projectId: id(ID_MAX_LENGTH) } })).toBe(true);
    expect(ok(updateTaskRequestSchema, { id: 'x', patch: { projectId: id(ID_MAX_LENGTH + 1) } })).toBe(false);
    expect(ok(updateTaskRequestSchema, { id: 'x', patch: { projectId: null } })).toBe(true);
  });

  it('프로젝트 상세 요청의 projectId', () => {
    expect(ok(projectDetailRequestSchema, { projectId: id(ID_MAX_LENGTH) })).toBe(true);
    expect(ok(projectDetailRequestSchema, { projectId: id(ID_MAX_LENGTH + 1) })).toBe(false);
  });

  it('컬렉션 scope의 task·project id', () => {
    expect(ok(taskScopeSchema, { kind: 'task', id: id(ID_MAX_LENGTH) })).toBe(true);
    expect(ok(taskScopeSchema, { kind: 'task', id: id(ID_MAX_LENGTH + 1) })).toBe(false);
    expect(ok(taskScopeSchema, { kind: 'project', projectId: id(ID_MAX_LENGTH) })).toBe(true);
    expect(ok(taskScopeSchema, { kind: 'project', projectId: id(ID_MAX_LENGTH + 1) })).toBe(false);
  });
});

describe('durationMin 상한', () => {
  it(`${TASK_DURATION_MAX_MIN}은 통과하고 ${TASK_DURATION_MAX_MIN + 1}은 거부한다 (생성·수정)`, () => {
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: TASK_DURATION_MAX_MIN })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: TASK_DURATION_MAX_MIN + 1 })).toBe(false);
    expect(ok(updateTaskRequestSchema, { id: 'x', patch: { durationMin: TASK_DURATION_MAX_MIN } })).toBe(true);
    expect(ok(updateTaskRequestSchema, { id: 'x', patch: { durationMin: TASK_DURATION_MAX_MIN + 1 } })).toBe(false);
  });

  it('하한(1)은 그대로다', () => {
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: 1 })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: 0 })).toBe(false);
  });
});

describe('조회 기간 상한', () => {
  const range = (from: string, to: string) => ({ from, to });
  // 2026-01-01 + 62일 = 2026-03-04
  const LIMIT_END = '2026-03-04';
  const OVER_END = '2026-03-05';

  it(`to - from = ${TASK_RANGE_MAX_DAYS}일은 통과하고 ${TASK_RANGE_MAX_DAYS + 1}일은 거부한다`, () => {
    expect(ok(taskRangeRequestSchema, range('2026-01-01', LIMIT_END))).toBe(true);
    expect(ok(taskRangeRequestSchema, range('2026-01-01', OVER_END))).toBe(false);
  });

  it('from = to (하루)는 통과하고 from > to는 거부한다', () => {
    expect(ok(taskRangeRequestSchema, range('2026-01-01', '2026-01-01'))).toBe(true);
    expect(ok(taskRangeRequestSchema, range('2026-01-02', '2026-01-01'))).toBe(false);
  });

  it('윤년·월 경계에서도 일수가 정확하다', () => {
    expect(ok(taskRangeRequestSchema, range('2028-01-01', '2028-03-03'))).toBe(true); // 31 + 29 + 2 = 62
    expect(ok(taskRangeRequestSchema, range('2028-01-01', '2028-03-04'))).toBe(false);
  });

  it('유효하지 않은 날짜 형식은 거부한다', () => {
    expect(ok(taskRangeRequestSchema, range('2026-01-01', 'nope'))).toBe(false);
  });

  it('컬렉션 scope(range)에도 같은 규칙이 걸린다', () => {
    expect(ok(taskScopeSchema, { kind: 'range', ...range('2026-01-01', LIMIT_END) })).toBe(true);
    expect(ok(taskScopeSchema, { kind: 'range', ...range('2026-01-01', OVER_END) })).toBe(false);
    expect(ok(taskScopeSchema, { kind: 'range', ...range('2026-01-02', '2026-01-01') })).toBe(false);
  });
});

describe('동기화 커서 상한', () => {
  it('MAX_SAFE_INTEGER는 통과하고 그 다음 값은 거부한다', () => {
    expect(ok(syncChangesRequestSchema, { cursor: SYNC_CURSOR_MAX })).toBe(true);
    expect(ok(syncChangesRequestSchema, { cursor: SYNC_CURSOR_MAX + 1 })).toBe(false);
  });

  it('0은 통과하고 음수·소수는 거부한다', () => {
    expect(ok(syncChangesRequestSchema, { cursor: 0 })).toBe(true);
    expect(ok(syncChangesRequestSchema, { cursor: -1 })).toBe(false);
    expect(ok(syncChangesRequestSchema, { cursor: 1.5 })).toBe(false);
  });
});

describe('델타 페이지 크기', () => {
  it('없거나 1부터 상한까지는 통과한다', () => {
    expect(ok(syncChangesRequestSchema, { cursor: 0 })).toBe(true);
    expect(ok(syncChangesRequestSchema, { cursor: 0, limit: 1 })).toBe(true);
    expect(ok(syncChangesRequestSchema, { cursor: 0, limit: SYNC_CHANGES_LIMIT_MAX })).toBe(true);
  });

  it('0·상한 초과·소수는 거부한다', () => {
    expect(ok(syncChangesRequestSchema, { cursor: 0, limit: 0 })).toBe(false);
    expect(ok(syncChangesRequestSchema, { cursor: 0, limit: SYNC_CHANGES_LIMIT_MAX + 1 })).toBe(false);
    expect(ok(syncChangesRequestSchema, { cursor: 0, limit: 1.5 })).toBe(false);
  });
});
