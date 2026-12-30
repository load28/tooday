import { describe, expect, it } from 'bun:test';
import type { Project, Task } from '@tooday/shared';
import { taskInsightsResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
import type { AnalyzeTaskPatternsInput } from '#bff/modules/task/insights';
import { addDays, analyzeTaskPatterns, insightWindows, timeBucketOf, weekdayOf } from '#bff/modules/task/insights';
import { DEFAULT_USER_QUOTAS } from '#bff/platform/config/limits';

// 오늘 = 2026-07-29(수). 28일 창 = 07-01(수) ~ 07-28(화), 7일 창 = 07-22(수) ~ 07-28(화)
const TODAY = '2026-07-29';
const MONDAYS = ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27'];

let seq = 0;
function task(overrides: Partial<Task> & { done?: boolean } = {}): Task {
  const { done, ...rest } = overrides;
  seq += 1;
  return {
    id: `t-${String(seq).padStart(4, '0')}`,
    projectId: null,
    title: `태스크 ${seq}`,
    date: '2026-07-15',
    startAt: '09:00',
    durationMin: 30,
    status: done ? 'done' : 'todo',
    version: 1,
    ...rest,
  };
}

/** 창 시작부터 하루씩 다른 날짜에 n개 — 요일 그룹이 표본 5개에 닿지 않게 퍼뜨린다 */
function spread(n: number, doneCount: number, overrides: Partial<Task> = {}, from = '2026-07-01'): Task[] {
  return Array.from({ length: n }, (_, i) => task({ date: addDays(from, i), done: i < doneCount, ...overrides }));
}

function analyze(input: Partial<AnalyzeTaskPatternsInput>) {
  const result = analyzeTaskPatterns({
    tasks: [],
    overdue: [],
    overdueCount: 0,
    projects: [],
    today: TODAY,
    days: 28,
    ...input,
  });
  // 응답이 계약 스키마를 항상 만족한다
  v.parse(taskInsightsResponseSchema, result);
  return result;
}

const kinds = (result: ReturnType<typeof analyze>) => result.insights.map((insight) => insight.kind);

describe('날짜 유틸', () => {
  it('addDays는 월·연·윤년 경계를 넘는다', () => {
    expect(addDays('2026-07-01', -1)).toBe('2026-06-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-07-29', -28)).toBe('2026-07-01');
  });

  it('weekdayOf는 0=월 … 6=일이다', () => {
    expect(weekdayOf('2026-07-27')).toBe(0);
    expect(weekdayOf('2026-07-29')).toBe(2);
    expect(weekdayOf('2026-08-02')).toBe(6);
  });

  it('timeBucketOf는 시간대 경계를 따른다', () => {
    expect(['00:00', '04:59', '05:00', '11:59', '12:00', '17:59', '18:00', '23:59'].map(timeBucketOf)).toEqual([
      'dawn',
      'dawn',
      'morning',
      'morning',
      'afternoon',
      'afternoon',
      'evening',
      'evening',
    ]);
  });

  it('지표 창은 오늘을 제외한 [today-N, today-1], 직전 기간은 그 앞 N일이다', () => {
    expect(insightWindows(TODAY, 7)).toEqual({
      current: { from: '2026-07-22', to: '2026-07-28' },
      previous: { from: '2026-07-15', to: '2026-07-21' },
    });
    expect(insightWindows(TODAY, 28)).toEqual({
      current: { from: '2026-07-01', to: '2026-07-28' },
      previous: { from: '2026-06-03', to: '2026-06-30' },
    });
  });
});

describe('analyzeTaskPatterns — 집계', () => {
  it('7일/28일 daily는 창의 모든 날짜를 빈 날 포함 오름차순으로 담는다', () => {
    const week = analyze({ days: 7, tasks: [task({ date: '2026-07-24', durationMin: 45, done: true })] });
    expect(week.period).toEqual({ from: '2026-07-22', to: '2026-07-28', days: 7 });
    expect(week.daily.map((day) => day.date)).toEqual([
      '2026-07-22',
      '2026-07-23',
      '2026-07-24',
      '2026-07-25',
      '2026-07-26',
      '2026-07-27',
      '2026-07-28',
    ]);
    expect(week.daily[2]).toEqual({ date: '2026-07-24', plannedCount: 1, doneCount: 1, plannedMinutes: 45 });
    expect(week.daily[0]).toEqual({ date: '2026-07-22', plannedCount: 0, doneCount: 0, plannedMinutes: 0 });

    const month = analyze({ days: 28 });
    expect(month.daily).toHaveLength(28);
    expect(month.daily[0]?.date).toBe('2026-07-01');
    expect(month.daily[27]?.date).toBe('2026-07-28');
  });

  it('오늘·창 이전 태스크는 지표에서 제외한다', () => {
    const result = analyze({
      days: 7,
      tasks: [
        task({ date: TODAY }),
        task({ date: '2026-07-21' }),
        task({ date: '2026-07-14' }),
        task({ date: '2026-07-28', done: true }),
      ],
    });
    expect(result.summary.plannedCount).toBe(1);
    expect(result.summary.doneCount).toBe(1);
    expect(result.daily.reduce((sum, day) => sum + day.plannedCount, 0)).toBe(1);
  });

  it('한 목록을 지표 창과 직전 기간으로 나누고, 두 기간 밖 날짜는 어느 쪽에도 세지 않는다', () => {
    const result = analyze({
      tasks: [
        ...spread(10, 10),
        ...spread(5, 0, {}, '2026-06-03'),
        task({ date: '2026-06-02', done: true }),
        task({ date: TODAY }),
      ],
    });
    expect(result.summary.plannedCount).toBe(10);
    expect(result.summary.completionRateDelta).toBe(100);
  });

  it('직전 기간은 첫날(06-03)과 마지막 날(06-30)을 모두 센다 (T376)', () => {
    const previous = [...spread(4, 0, {}, '2026-06-03'), task({ date: '2026-06-30' })];
    expect(analyze({ tasks: [...spread(10, 10), ...previous] }).summary.completionRateDelta).toBe(100);
  });

  it('지금 완료율이 0%여도 직전 기간과의 차이를 준다 (T376)', () => {
    const result = analyze({ tasks: [...spread(10, 0), ...spread(5, 5, {}, '2026-06-03')] });
    expect(result.summary).toMatchObject({ completionRate: 0, completionRateDelta: -100 });
  });

  it('summary는 계획·완료 개수와 분을 세고, 표본 0이면 완료율 null', () => {
    const result = analyze({
      tasks: [
        task({ durationMin: 60, done: true }),
        task({ durationMin: 30, done: true }),
        task({ durationMin: 45, status: 'doing' }),
        task({ durationMin: 15 }),
      ],
    });
    expect(result.summary).toEqual({
      plannedCount: 4,
      doneCount: 2,
      completionRate: 0.5,
      plannedMinutes: 150,
      doneMinutes: 90,
      completionRateDelta: null,
    });
    expect(analyze({}).summary.completionRate).toBeNull();
  });

  it('insufficient는 창 내 태스크 < 10 이면 true', () => {
    expect(analyze({ tasks: spread(9, 0) }).insufficient).toBe(true);
    expect(analyze({ tasks: spread(10, 0) }).insufficient).toBe(false);
  });

  it('byWeekday(길이 7, 0=월)·byTimeBucket(길이 4, 순서 고정)을 센다', () => {
    const result = analyze({
      tasks: [
        task({ date: '2026-07-27', startAt: '04:59', done: true }),
        task({ date: '2026-07-27', startAt: '18:00' }),
        task({ date: '2026-07-26', startAt: '12:00', done: true }),
      ],
    });
    expect(result.byWeekday).toHaveLength(7);
    expect(result.byWeekday[0]).toEqual({ weekday: 0, plannedCount: 2, doneCount: 1, completionRate: 0.5 });
    expect(result.byWeekday[6]).toEqual({ weekday: 6, plannedCount: 1, doneCount: 1, completionRate: 1 });
    expect(result.byWeekday[3]).toEqual({ weekday: 3, plannedCount: 0, doneCount: 0, completionRate: null });
    expect(result.byTimeBucket.map((row) => [row.bucket, row.plannedCount])).toEqual([
      ['dawn', 1],
      ['morning', 0],
      ['afternoon', 1],
      ['evening', 1],
    ]);
  });

  it('byWeekday는 직전 기간의 업무를 세지 않는다 — 지표 창의 수요일 하나, 직전 기간의 목요일 하나 (T376)', () => {
    const { byWeekday } = analyze({ tasks: [task({ date: '2026-07-15' }), task({ date: '2026-06-11' })] });
    expect(byWeekday.map((row) => row.plannedCount)).toEqual([0, 0, 1, 0, 0, 0, 0]);
  });

  it('byProject는 plannedCount desc, 프로젝트 없음은 projectId null, 이름·색은 프로젝트 라벨에서', () => {
    const projects: Project[] = [
      { id: 'p-a', name: '알파', color: 'blue' },
      { id: 'p-b', name: '베타', color: 'mint' },
    ];
    const result = analyze({
      projects,
      tasks: [
        task({ projectId: 'p-b', done: true }),
        task({ projectId: 'p-b' }),
        task({ projectId: 'p-b' }),
        task({ projectId: 'p-a', done: true }),
        task({ projectId: null }),
      ],
    });
    expect(result.byProject).toEqual([
      { projectId: 'p-b', name: '베타', color: 'mint', plannedCount: 3, doneCount: 1, completionRate: 1 / 3 },
      { projectId: 'p-a', name: '알파', color: 'blue', plannedCount: 1, doneCount: 1, completionRate: 1 },
      { projectId: null, name: null, color: null, plannedCount: 1, doneCount: 0, completionRate: 0 },
    ]);
  });

  it('계획 수가 같은 프로젝트는 이름 순, 이름도 같으면 id 순이다 (T376)', () => {
    const projects: Project[] = [
      { id: 'p-1', name: '나', color: 'blue' },
      { id: 'p-2', name: '나', color: 'mint' },
      { id: 'p-3', name: '가', color: 'pink' },
    ];
    const tasks = ['p-2', 'p-1', 'p-3'].map((projectId) => task({ projectId }));
    expect(analyze({ projects, tasks }).byProject.map((row) => row.projectId)).toEqual(['p-3', 'p-1', 'p-2']);
  });

  it('이름을 모르는 프로젝트는 프로젝트 없음과 따로 센다 (T376)', () => {
    const { byProject } = analyze({
      tasks: [task({ projectId: 'p-gone' }), task({ projectId: 'p-gone' }), task({ projectId: null })],
    });
    expect(byProject.map((row) => [row.projectId, row.name, row.plannedCount])).toEqual([
      ['p-gone', null, 2],
      [null, null, 1],
    ]);
  });

  it('쿼터만큼의 태스크가 한 날짜·한 프로젝트에 몰려도 한 번 훑어 센다', () => {
    const count = DEFAULT_USER_QUOTAS.tasksPerUser;
    const tasks = Array.from({ length: count }, (_, i) => task({ projectId: 'p-a', done: i % 2 === 0 }));
    const startedAt = performance.now();
    const result = analyze({ tasks, projects: [{ id: 'p-a', name: '알파', color: 'blue' }] });
    expect(performance.now() - startedAt).toBeLessThan(250);
    expect(result.daily.find((day) => day.date === '2026-07-15')?.plannedCount).toBe(count);
    expect(result.byProject).toEqual([
      { projectId: 'p-a', name: '알파', color: 'blue', plannedCount: count, doneCount: count / 2, completionRate: 0.5 },
    ]);
  });

  it('밀린 일은 최대 20개, count는 전체', () => {
    const overdue = Array.from({ length: 25 }, () => task({ date: '2026-06-01' }));
    const result = analyze({ overdue, overdueCount: 25 });
    expect(result.overdue.count).toBe(25);
    expect(result.overdue.tasks).toEqual(overdue.slice(0, 20));
  });
});

describe('analyzeTaskPatterns — 진단 룰', () => {
  it('표본이 충분하고 문제 패턴이 없으면 진단이 없다', () => {
    expect(analyze({ tasks: spread(10, 5) }).insights).toEqual([]);
  });

  it('overdue: 0개 미발동, 1–4개 warning, 5개 이상 critical', () => {
    expect(kinds(analyze({ overdueCount: 0 }))).toEqual([]);
    expect(analyze({ overdueCount: 1 }).insights).toEqual([{ kind: 'overdue', severity: 'warning', params: { count: 1 } }]);
    expect(analyze({ overdueCount: 4 }).insights[0]?.severity).toBe('warning');
    expect(analyze({ overdueCount: 5 }).insights).toEqual([{ kind: 'overdue', severity: 'critical', params: { count: 5 } }]);
  });

  it('insufficient면 다른 룰이 성립해도 overdue만 평가한다', () => {
    // 9개 — 직전 기간 대비 +100%p지만 표본 부족
    const result = analyze({ tasks: [...spread(9, 9), ...spread(10, 0, {}, '2026-06-03')], overdueCount: 2 });
    expect(result.insufficient).toBe(true);
    expect(kinds(result)).toEqual(['overdue']);
  });

  describe('overload — 계획 > 480분인 날 ≥ 2일, 완료율이 나머지 날보다 20%p 이상 낮음', () => {
    // 7일 창: 07-22(수)·07-23(목)이 과부하 날(각 81분 × 6 = 486분), 나머지 5일은 하루 1개
    function scenario({ minutes = 81, overloadDays = ['2026-07-22', '2026-07-23'], done = [2, 1] } = {}) {
      const heavy = overloadDays.flatMap((date, d) =>
        Array.from({ length: 6 }, (_, i) => task({ date, durationMin: minutes, done: i < (done[d] ?? 0) })),
      );
      const light = ['2026-07-24', '2026-07-25', '2026-07-26', '2026-07-27', '2026-07-28'].map((date, i) =>
        task({ date, done: i < 3 }),
      );
      return analyze({ days: 7, tasks: [...heavy, ...light] });
    }

    it('발동 — 과부하 25% vs 보통 60%', () => {
      expect(scenario().insights).toEqual([
        {
          kind: 'overload',
          severity: 'warning',
          params: { thresholdHours: 8, overloadRate: 0.25, normalRate: 0.6, days: 2 },
        },
      ]);
    });

    it('격차가 20%p 미만이면 미발동 — 과부하 5/12(≈41.7%) vs 보통 60%', () => {
      expect(kinds(scenario({ done: [3, 2] }))).toEqual([]);
    });

    it('정확히 480분인 날은 과부하가 아니다', () => {
      expect(kinds(scenario({ minutes: 80 }))).toEqual([]);
    });

    it('과부하 날이 1일이면 미발동', () => {
      const result = analyze({
        days: 7,
        tasks: [
          ...Array.from({ length: 6 }, () => task({ date: '2026-07-22', durationMin: 81 })),
          ...['2026-07-23', '2026-07-24', '2026-07-25', '2026-07-26', '2026-07-27'].map((date) => task({ date, done: true })),
        ],
      });
      expect(kinds(result)).not.toContain('overload');
    });
  });

  describe('weakTime — 표본 ≥ 5인 최저 시간대가 전체보다 20%p 이상 낮음', () => {
    it('발동 — 저녁 20% vs 전체 50%, 권장 시간대는 아침', () => {
      const tasks = [...spread(5, 4, { startAt: '09:00' }), ...spread(5, 1, { startAt: '19:00' }, '2026-07-10')];
      expect(analyze({ tasks }).insights).toEqual([
        {
          kind: 'weakTime',
          severity: 'warning',
          params: { bucket: 'evening', rate: 0.2, overallRate: 0.5, bestBucket: 'morning' },
        },
      ]);
    });

    it('저녁 표본이 4개면 비교 그룹이 1개뿐이라 미발동', () => {
      const tasks = [...spread(6, 5, { startAt: '09:00' }), ...spread(4, 0, { startAt: '19:00' }, '2026-07-10')];
      expect(kinds(analyze({ tasks }))).toEqual([]);
    });

    it('격차가 20%p 미만이면 미발동 — 저녁 40% vs 전체 50%', () => {
      const tasks = [...spread(5, 3, { startAt: '09:00' }), ...spread(5, 2, { startAt: '19:00' }, '2026-07-10')];
      expect(kinds(analyze({ tasks }))).toEqual([]);
    });

    it('비율이 같은 시간대가 여럿이면 이른 시간대를 고른다', () => {
      const worstTie = [
        ...spread(5, 1, { startAt: '09:00' }),
        ...spread(5, 1, { startAt: '19:00' }, '2026-07-06'),
        ...spread(5, 5, { startAt: '13:00' }, '2026-07-11'),
      ];
      expect(analyze({ tasks: worstTie }).insights[0]?.params).toMatchObject({ bucket: 'morning', bestBucket: 'afternoon' });
      const bestTie = [
        ...spread(5, 5, { startAt: '03:00' }),
        ...spread(5, 1, { startAt: '19:00' }, '2026-07-06'),
        ...spread(5, 5, { startAt: '13:00' }, '2026-07-11'),
      ];
      expect(analyze({ tasks: bestTie }).insights[0]?.params).toMatchObject({ bucket: 'evening', bestBucket: 'dawn' });
    });

    it('최고가 전체보다 낮으면 미발동 — morning 1/5, afternoon 2/5, dawn 4/4, evening 4/4', () => {
      // afternoon 40% < overall 11/18(≈61%). (1)(2)(3)은 충족하지만 (4) best ≥ overall 이 아니다.
      const tasks = [
        ...spread(5, 1, { startAt: '09:00' }),
        ...spread(5, 2, { startAt: '13:00' }, '2026-07-06'),
        ...spread(4, 4, { startAt: '03:00' }, '2026-07-11'),
        ...spread(4, 4, { startAt: '19:00' }, '2026-07-15'),
      ];
      const result = analyze({ tasks });
      expect(result.summary.completionRate).toBe(11 / 18);
      expect(kinds(result)).toEqual([]);
    });

    it('발동 — 최고가 전체와 정확히 같을 때(경계), 나머지 조건도 충족', () => {
      // morning 1/5(20%), afternoon 3/5(60%), dawn 4/4, evening 1/1 → overall 9/15=60%. 최고-최저 40%p.
      const tasks = [
        ...spread(5, 1, { startAt: '09:00' }),
        ...spread(5, 3, { startAt: '13:00' }, '2026-07-06'),
        ...spread(4, 4, { startAt: '03:00' }, '2026-07-11'),
        ...spread(1, 1, { startAt: '19:00' }, '2026-07-15'),
      ];
      const result = analyze({ tasks });
      expect(result.summary.completionRate).toBe(0.6);
      expect(result.insights).toEqual([
        {
          kind: 'weakTime',
          severity: 'warning',
          params: { bucket: 'morning', rate: 0.2, overallRate: 0.6, bestBucket: 'afternoon' },
        },
      ]);
    });

    it('최고-최저 격차가 경계 바로 아래(17.5%p)면 미발동 — 전체 대비 조건은 만족', () => {
      // morning 1/5(20%), afternoon 3/8(37.5%), dawn 4/4, evening 4/4 → overall 12/21, 전체 대비 37.1%p.
      // (1)은 충족하지만 (2) 최고-최저 17.5%p < 20%p. (최고 37.5% < 전체라 (4)도 미충족)
      const tasks = [
        ...spread(5, 1, { startAt: '09:00' }),
        ...spread(8, 3, { startAt: '13:00' }, '2026-07-06'),
        ...spread(4, 4, { startAt: '03:00' }, '2026-07-14'),
        ...spread(4, 4, { startAt: '19:00' }, '2026-07-18'),
      ];
      const result = analyze({ tasks });
      expect(result.summary.completionRate).toBe(12 / 21);
      expect(kinds(result)).toEqual([]);
    });

    it('최고-최저만 20%p에 못 미쳐도 미발동 — 2/17 vs 13/41은 19.9%p, 전체 대비는 20%p', () => {
      const tasks = [
        ...spread(17, 2, { startAt: '09:00' }),
        ...spread(21, 13, { startAt: '13:00' }),
        ...spread(20, 0, { startAt: '13:00' }),
        ...spread(4, 4, { startAt: '03:00' }),
        ...spread(1, 1, { startAt: '19:00' }),
      ];
      const result = analyze({ tasks });
      expect(result.summary.completionRate).toBe(20 / 63);
      expect(kinds(result)).not.toContain('weakTime');
    });

    it('표본 충분 시간대 완료율이 모두 같으면 bucket === bestBucket가 되어 미발동', () => {
      // morning 1/5, afternoon 1/5, dawn 4/4, evening 4/4 → 최고·최저가 둘 다 20%, overall 10/18.
      // (2) 격차 0, (3) bucket === bestBucket. (전체 55.6%라 (1)은 충족, (4)는 미충족)
      const tasks = [
        ...spread(5, 1, { startAt: '09:00' }),
        ...spread(5, 1, { startAt: '13:00' }, '2026-07-06'),
        ...spread(4, 4, { startAt: '03:00' }, '2026-07-11'),
        ...spread(4, 4, { startAt: '19:00' }, '2026-07-15'),
      ];
      expect(kinds(analyze({ tasks }))).toEqual([]);
    });
  });

  describe('weakWeekday — 표본 ≥ 5인 최저 요일이 전체보다 20%p 이상 낮음', () => {
    it('발동 — 월요일 0% vs 전체 7/15', () => {
      const mondays = [...MONDAYS, MONDAYS[0] as string].map((date) => task({ date }));
      const others = ['2026-07-01', '2026-07-02', '2026-07-03', '2026-07-04', '2026-07-05'].flatMap((date, i) =>
        [0, 1].map((j) => task({ date, done: i * 2 + j < 7 })),
      );
      expect(analyze({ tasks: [...mondays, ...others] }).insights).toEqual([
        { kind: 'weakWeekday', severity: 'warning', params: { weekday: 0, rate: 0, overallRate: 7 / 15 } },
      ]);
    });

    it('표본이 충분한 요일이 여럿이면 가장 낮은 요일을 고른다 — 월 0/5, 화 5/5', () => {
      const tasks = [0, 1, 2, 3, 4].flatMap(() => [task({ date: '2026-07-06' }), task({ date: '2026-07-07', done: true })]);
      expect(analyze({ tasks }).insights).toEqual([
        { kind: 'weakWeekday', severity: 'warning', params: { weekday: 0, rate: 0, overallRate: 0.5 } },
      ]);
    });

    it('월요일 표본이 4개면 미발동', () => {
      const mondays = MONDAYS.map((date) => task({ date }));
      expect(kinds(analyze({ tasks: [...mondays, ...spread(6, 6, {}, '2026-07-07')] }))).toEqual([]);
    });
  });

  describe('longTask — 90분 이상 그룹이 90분 미만 그룹보다 20%p 이상 낮음', () => {
    it('발동 — 정확히 20%p(40% vs 60%)도 발동한다', () => {
      const tasks = [...spread(5, 2, { durationMin: 90 }), ...spread(5, 3, { durationMin: 30 }, '2026-07-10')];
      expect(analyze({ tasks }).insights).toEqual([
        { kind: 'longTask', severity: 'warning', params: { minutes: 90, longRate: 0.4, shortRate: 0.6 } },
      ]);
    });

    it('격차가 20%p 미만이면 미발동 — 2/5(40%) vs 13/22(≈59.1%)', () => {
      const tasks = [...spread(5, 2, { durationMin: 90 }), ...spread(22, 13, { durationMin: 30 }, '2026-07-06')];
      expect(kinds(analyze({ tasks }))).toEqual([]);
    });

    it('직전 기간의 긴 일정은 세지 않는다', () => {
      const tasks = [
        ...spread(5, 3, { durationMin: 90 }),
        ...spread(5, 3, { durationMin: 30 }, '2026-07-10'),
        ...spread(5, 0, { durationMin: 90 }, '2026-06-03'),
      ];
      expect(kinds(analyze({ tasks }))).toEqual(['improving']);
    });

    it('89분은 긴 일정이 아니다', () => {
      const tasks = [...spread(5, 2, { durationMin: 89 }), ...spread(5, 3, { durationMin: 30 }, '2026-07-10')];
      expect(kinds(analyze({ tasks }))).toEqual([]);
    });

    it('긴 일정 표본이 4개면 미발동', () => {
      const tasks = [...spread(4, 0, { durationMin: 120 }), ...spread(6, 6, { durationMin: 30 }, '2026-07-10')];
      expect(kinds(analyze({ tasks }))).toEqual([]);
    });
  });

  describe('stalledProject — planned ≥ 5 && 완료율 < 40%인 프로젝트 중 가장 낮은 1개', () => {
    const projects: Project[] = [
      { id: 'p-a', name: '알파', color: 'blue' },
      { id: 'p-b', name: '베타', color: 'mint' },
      { id: 'p-c', name: '감마', color: 'pink' },
    ];

    it('발동 — 가장 낮은 프로젝트 하나만', () => {
      const tasks = [
        ...spread(5, 1, { projectId: 'p-a' }),
        ...spread(5, 0, { projectId: 'p-b' }, '2026-07-06'),
        ...spread(5, 5, {}, '2026-07-11'),
      ];
      expect(analyze({ tasks, projects }).insights).toEqual([
        { kind: 'stalledProject', severity: 'warning', params: { projectId: 'p-b', name: '베타', rate: 0 } },
      ]);
    });

    it('정확히 40%는 미발동, 표본 4개도 미발동', () => {
      const tasks = [
        ...spread(5, 2, { projectId: 'p-a' }),
        ...spread(4, 0, { projectId: 'p-c' }, '2026-07-06'),
        ...spread(5, 3, {}, '2026-07-11'),
      ];
      expect(kinds(analyze({ tasks, projects }))).toEqual([]);
    });

    it('이름을 모르는 프로젝트는 고르지 않는다', () => {
      const tasks = [...spread(5, 0, { projectId: 'p-gone' }), ...spread(5, 5, {}, '2026-07-06')];
      expect(kinds(analyze({ tasks, projects }))).toEqual([]);
    });
  });

  describe('improving / declining — 직전 기간 대비 ±10%p', () => {
    const prev = spread(10, 5, {}, '2026-06-03'); // 50%

    it('completionRateDelta는 퍼센트포인트이고, 정확히 +10%p면 improving', () => {
      const result = analyze({ tasks: [...spread(10, 6), ...prev] });
      expect(result.summary.completionRateDelta).toBe(10);
      expect(result.insights).toEqual([{ kind: 'improving', severity: 'positive', params: { delta: 10 } }]);
    });

    it('정확히 -10%p면 declining', () => {
      const result = analyze({ tasks: [...spread(10, 4), ...prev] });
      expect(result.insights).toEqual([{ kind: 'declining', severity: 'warning', params: { delta: -10 } }]);
    });

    it('|delta| < 10이면 미발동', () => {
      const result = analyze({ tasks: [...spread(11, 6), ...prev] }); // 54.5%
      expect(result.summary.completionRateDelta).toBe(4.5);
      expect(kinds(result)).toEqual([]);
    });

    it('±10%p 바로 아래(9.1%p)도 미발동', () => {
      const up = analyze({ tasks: [...spread(22, 13), ...prev] });
      const down = analyze({ tasks: [...spread(22, 9), ...prev] });
      expect([up, down].map((result) => result.summary.completionRateDelta)).toEqual([9.1, -9.1]);
      expect([up, down].map(kinds)).toEqual([[], []]);
    });

    it('직전 기간 표본 < 5면 delta는 null이고 추세 룰은 미발동', () => {
      const result = analyze({ tasks: [...spread(10, 10), ...spread(4, 0, {}, '2026-06-03')] });
      expect(result.summary.completionRateDelta).toBeNull();
      expect(kinds(result)).toEqual([]);
      expect(analyze({ tasks: [...spread(10, 10), ...spread(5, 0, {}, '2026-06-03')] }).summary.completionRateDelta).toBe(100);
    });
  });

  it('정렬은 severity → 룰 표 순서, 최대 5개', () => {
    const projects: Project[] = [{ id: 'p-a', name: '알파', color: 'blue' }];
    // 월요일 두 날에 저녁·130분·프로젝트 알파 4개씩(520분) 전부 미완료, 나머지는 아침 30분 완료
    const heavy = [MONDAYS[0], MONDAYS[1]].flatMap((date) =>
      Array.from({ length: 4 }, () => task({ date, startAt: '19:00', durationMin: 130, projectId: 'p-a' })),
    );
    const light = [
      '2026-07-01',
      '2026-07-02',
      '2026-07-03',
      '2026-07-04',
      '2026-07-05',
      '2026-07-07',
      '2026-07-08',
      '2026-07-09',
      '2026-07-10',
      '2026-07-11',
    ].map((date) => task({ date, done: true }));
    const result = analyze({
      tasks: [...heavy, ...light, ...spread(10, 0, {}, '2026-06-03')],
      projects,
      overdueCount: 7,
    });
    // overload·weakTime·weakWeekday·longTask·stalledProject(warning) + improving(positive) 모두 성립하지만 5개로 자른다
    expect(result.insights.map((insight) => [insight.kind, insight.severity])).toEqual([
      ['overdue', 'critical'],
      ['overload', 'warning'],
      ['weakTime', 'warning'],
      ['weakWeekday', 'warning'],
      ['longTask', 'warning'],
    ]);
  });

  it('warning끼리는 룰 표 순서 — 밀린 일이 맨 앞, 하락 추세가 맨 뒤', () => {
    const projects: Project[] = [{ id: 'p-a', name: '알파', color: 'blue' }];
    const tasks = [...spread(5, 1, { projectId: 'p-a' }), ...spread(5, 5, {}, '2026-07-06')]; // 60%
    const result = analyze({ tasks: [...tasks, ...spread(10, 10, {}, '2026-06-03')], projects, overdueCount: 1 });
    expect(kinds(result)).toEqual(['overdue', 'stalledProject', 'declining']);
  });

  it('positive는 warning 뒤에 온다', () => {
    const projects: Project[] = [{ id: 'p-a', name: '알파', color: 'blue' }];
    const tasks = [...spread(5, 1, { projectId: 'p-a' }), ...spread(5, 5, {}, '2026-07-06')]; // 60%
    const result = analyze({ tasks: [...tasks, ...spread(10, 0, {}, '2026-06-03')], projects });
    expect(kinds(result)).toEqual(['stalledProject', 'improving']);
  });
});
