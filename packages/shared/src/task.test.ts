import { afterEach, describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import {
  createProjectRequestSchema,
  createTaskRequestSchema,
  insightSchema,
  isEntityId,
  PROJECT_NAME_MAX_LENGTH,
  projectDetailRequestSchema,
  SYNC_CHANGES_LIMIT_MAX,
  SYNC_CURSOR_MAX,
  syncChangesRequestSchema,
  TASK_DURATION_MAX_MIN,
  TASK_RANGE_MAX_DAYS,
  TASK_TITLE_MAX_LENGTH,
  taskIdRequestSchema,
  taskInsightsRequestSchema,
  taskRangeRequestSchema,
  taskSchema,
  taskScopeSchema,
  updateTaskRequestSchema,
} from './index';

const ok = (schema: v.GenericSchema, input: unknown) => v.safeParse(schema, input).success;

const ID = '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b';
const validTask = { title: 't', date: '2026-01-01', startAt: '09:00', durationMin: 30 };

describe('태스크 제목 상한', () => {
  it(`${TASK_TITLE_MAX_LENGTH}자는 통과하고 ${TASK_TITLE_MAX_LENGTH + 1}자는 거부한다 (생성)`, () => {
    expect(ok(createTaskRequestSchema, { ...validTask, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH) })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, title: 'a'.repeat(TASK_TITLE_MAX_LENGTH + 1) })).toBe(false);
  });

  it('수정 patch의 제목에도 같은 상한이 걸린다', () => {
    const patch = (title: string) => ({ id: ID, patch: { title } });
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

describe('id 형식 (T245)', () => {
  const REQUEST_IDS: { name: string; schema: v.GenericSchema; input: (id: string) => object }[] = [
    { name: '태스크 단건의 id', schema: taskIdRequestSchema, input: (id) => ({ id }) },
    { name: '태스크 수정의 id', schema: updateTaskRequestSchema, input: (id) => ({ id, patch: { status: 'done' } }) },
    {
      name: '태스크 수정의 projectId',
      schema: updateTaskRequestSchema,
      input: (id) => ({ id: ID, patch: { projectId: id } }),
    },
    { name: '태스크 생성의 id', schema: createTaskRequestSchema, input: (id) => ({ ...validTask, id }) },
    { name: '태스크 생성의 projectId', schema: createTaskRequestSchema, input: (id) => ({ ...validTask, projectId: id }) },
    { name: '프로젝트 생성의 id', schema: createProjectRequestSchema, input: (id) => ({ id, name: 'p', color: 'blue' }) },
    { name: '프로젝트 상세의 projectId', schema: projectDetailRequestSchema, input: (id) => ({ projectId: id }) },
    { name: '컬렉션 scope의 태스크 id', schema: taskScopeSchema, input: (id) => ({ kind: 'task', id }) },
    { name: '컬렉션 scope의 projectId', schema: taskScopeSchema, input: (id) => ({ kind: 'project', projectId: id }) },
  ];
  const WELL_FORMED = [ID, Bun.randomUUIDv7(), '00000000-0000-0000-0000-000000000000', ID.toUpperCase()];
  const MALFORMED = [
    'secret-input',
    ID.replaceAll('-', ''),
    `{${ID}}`,
    ` ${ID}`,
    `${ID} `,
    `${ID}\n`,
    `${ID}0`,
    ID.replace('3', 'g'),
    '',
  ];

  it.each(REQUEST_IDS)('$name: UUID는 버전과 상관없이 받아 소문자로 내보낸다', ({ schema, input }) => {
    for (const id of WELL_FORMED) {
      expect(v.parse(schema, input(id))).toMatchObject(input(id.toLowerCase()));
    }
  });

  it.each(REQUEST_IDS)('$name: UUID가 아니면 입력을 싣지 않은 문구 하나로 거부한다', ({ schema, input }) => {
    for (const id of MALFORMED) {
      const messages = v.safeParse(schema, input(id)).issues?.map((issue) => issue.message);
      expect({ id, messages }).toEqual({ id, messages: ['id는 UUID 형식이어야 합니다'] });
    }
  });

  it('프로젝트가 없는 태스크의 projectId는 null로 보내거나 생략한다', () => {
    expect(v.parse(createTaskRequestSchema, { ...validTask, projectId: null })).toEqual({ ...validTask, projectId: null });
    expect(v.parse(createTaskRequestSchema, validTask)).toEqual({ ...validTask, projectId: null });
    const removal = { id: ID, patch: { projectId: null } };
    expect(v.parse(updateTaskRequestSchema, removal)).toEqual(removal);
  });

  it('isEntityId는 요청과 같은 규칙으로 답한다', () => {
    expect(WELL_FORMED.filter((id) => !isEntityId(id))).toEqual([]);
    expect(MALFORMED.filter(isEntityId)).toEqual([]);
  });
});

describe('durationMin 상한', () => {
  it(`${TASK_DURATION_MAX_MIN}은 통과하고 ${TASK_DURATION_MAX_MIN + 1}은 거부한다 (생성·수정)`, () => {
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: TASK_DURATION_MAX_MIN })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: TASK_DURATION_MAX_MIN + 1 })).toBe(false);
    expect(ok(updateTaskRequestSchema, { id: ID, patch: { durationMin: TASK_DURATION_MAX_MIN } })).toBe(true);
    expect(ok(updateTaskRequestSchema, { id: ID, patch: { durationMin: TASK_DURATION_MAX_MIN + 1 } })).toBe(false);
  });

  it('하한(1)은 그대로다', () => {
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: 1 })).toBe(true);
    expect(ok(createTaskRequestSchema, { ...validTask, durationMin: 0 })).toBe(false);
  });
});

describe('달력에 있는 날짜 (T369)', () => {
  const dayAfter = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);
  const firstOfMonth = (date: string) => `${date.slice(0, 8)}01`;
  const REQUEST_DATES: { name: string; schema: v.GenericSchema; input: (date: string) => object }[] = [
    { name: '태스크 생성의 date', schema: createTaskRequestSchema, input: (date) => ({ ...validTask, date }) },
    { name: '태스크 수정의 date', schema: updateTaskRequestSchema, input: (date) => ({ id: ID, patch: { date } }) },
    { name: '기간 조회의 from', schema: taskRangeRequestSchema, input: (from) => ({ from, to: dayAfter(from) }) },
    { name: '기간 조회의 to', schema: taskRangeRequestSchema, input: (to) => ({ from: firstOfMonth(to), to }) },
    { name: '컬렉션 scope의 from', schema: taskScopeSchema, input: (from) => ({ kind: 'range', from, to: dayAfter(from) }) },
    { name: '컬렉션 scope의 to', schema: taskScopeSchema, input: (to) => ({ kind: 'range', from: firstOfMonth(to), to }) },
    { name: '인사이트의 today', schema: taskInsightsRequestSchema, input: (today) => ({ today, days: 7 }) },
  ];
  const messagesOf = (schema: v.GenericSchema, input: object) =>
    v.safeParse(schema, input).issues?.map((issue) => issue.message) ?? [];

  it.each(REQUEST_DATES)('$name: 달력에 있는 날은 받고 없는 날은 그 까닭으로 거부한다', ({ schema, input }) => {
    for (const date of ['2026-02-28', '2028-02-29', '2000-02-29', '2026-04-30', '2026-12-31']) {
      expect({ date, messages: messagesOf(schema, input(date)) }).toEqual({ date, messages: [] });
    }
    for (const date of ['2026-02-29', '2026-02-30', '2026-02-31', '2100-02-29', '2026-04-31']) {
      expect({ date, messages: messagesOf(schema, input(date)) }).toEqual({ date, messages: ['달력에 있는 날짜여야 합니다'] });
    }
  });

  it.each(REQUEST_DATES)('$name: 시각까지 붙은 날짜는 전처럼 거부한다', ({ schema, input }) => {
    expect(ok(schema, input('2026-02-28T00:00:00.000Z'))).toBe(false);
  });

  describe('시간대', () => {
    const { TZ = 'UTC' } = process.env;
    afterEach(() => {
      process.env.TZ = TZ;
    });

    it.each(['Asia/Seoul', 'America/New_York'])('%s에서도 같은 날을 받고 거부한다', (zone) => {
      process.env.TZ = zone;
      const accepted = ['2026-01-01', '2026-02-28', '2026-02-30'].filter((date) =>
        ok(createTaskRequestSchema, { ...validTask, date }),
      );
      expect(accepted).toEqual(['2026-01-01', '2026-02-28']);
    });
  });

  it('이미 저장된 없는 날은 답에서 거부하지 않는다', () => {
    const stored = { ...validTask, id: ID, projectId: null, date: '2026-02-30', status: 'todo', version: 1 };
    expect(ok(taskSchema, stored)).toBe(true);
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

describe('인사이트 진단의 params', () => {
  const weakTime = { bucket: 'evening', rate: 0.2, overallRate: 0.6, bestBucket: 'morning' };
  const diagnosis = (kind: string, params: object) => ({ kind, severity: 'warning', params });

  it('종류마다 자기 params를 받는다', () => {
    expect(ok(insightSchema, diagnosis('weakTime', weakTime))).toBe(true);
    expect(ok(insightSchema, diagnosis('improving', { delta: 12 }))).toBe(true);
  });

  it('비율은 0과 1도 받는다', () => {
    expect(ok(insightSchema, diagnosis('weakTime', { ...weakTime, rate: 0, overallRate: 1 }))).toBe(true);
  });

  it.each([
    ['다른 종류의 params', 'improving', weakTime],
    ['이름이 틀린 params', 'weakTime', { bucket: 'evening', rate: 0.2, overallRate: 0.6, best: 'morning' }],
    ['모르는 시간대', 'weakTime', { ...weakTime, bucket: 'night' }],
    ['숫자가 아닌 비율', 'weakTime', { ...weakTime, rate: '0.2' }],
    ['1을 넘는 비율', 'weakTime', { ...weakTime, rate: 1.2 }],
    ['0보다 작은 비율', 'weakTime', { ...weakTime, rate: -0.2 }],
    ['모르는 종류', 'other', weakTime],
  ])('거부한다: %s', (_name, kind, params) => {
    expect(ok(insightSchema, diagnosis(kind, params))).toBe(false);
  });
});
