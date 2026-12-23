import * as v from 'valibot';
import { storableTextSchema } from './text';

export const TASK_STATUSES = ['todo', 'doing', 'done'] as const;
export const taskStatusSchema = v.picklist(TASK_STATUSES);

export const PROJECT_COLORS = ['blue', 'mint', 'violet', 'amber', 'pink', 'gray'] as const;
export const projectColorSchema = v.picklist(PROJECT_COLORS);

/** 'YYYY-MM-DD' — 시간대 없는 사용자 로컬 캘린더 날짜. 문자열 비교가 곧 날짜 비교다. */
const isoDateSchema = v.pipe(v.string(), v.isoDate());
/** 'HH:mm' */
const isoTimeSchema = v.pipe(v.string(), v.isoTime());

// ── 입력 상한 (T051) — 저장소·CPU 남용을 막는 요청 스키마 경계값. 응답 스키마에는 걸지 않는다 ──
export const TASK_TITLE_MAX_LENGTH = 200;
export const PROJECT_NAME_MAX_LENGTH = 50;
/** 태스크 소요 시간 상한(분) — 하루 24시간 */
export const TASK_DURATION_MAX_MIN = 1440;
/** 날짜 범위 조회 상한 — `to - from`이 이 일수 이하여야 한다 */
export const TASK_RANGE_MAX_DAYS = 62;
/** 동기화 커서 상한 — JS 안전 정수 범위 밖 값은 DB bigint 비교에서 정밀도를 잃는다 */
export const SYNC_CURSOR_MAX = Number.MAX_SAFE_INTEGER;
export const SYNC_CHANGES_LIMIT_MAX = 1000;

const idRequestSchema = v.pipe(v.string(), v.uuid('id는 UUID 형식이어야 합니다'), v.toLowerCase());
export const isEntityId = (value: string): boolean => v.is(idRequestSchema, value);

const taskTitleRequestSchema = v.pipe(storableTextSchema, v.trim(), v.minLength(1), v.maxLength(TASK_TITLE_MAX_LENGTH));
const durationMinRequestSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(TASK_DURATION_MAX_MIN));

const MS_PER_DAY = 86_400_000;

export const projectSchema = v.object({
  id: v.string(),
  name: v.string(),
  color: projectColorSchema,
});

export const taskSchema = v.object({
  id: v.string(),
  projectId: v.nullable(v.string()),
  title: v.string(),
  date: isoDateSchema,
  startAt: isoTimeSchema,
  durationMin: v.pipe(v.number(), v.integer(), v.minValue(1)),
  status: taskStatusSchema,
  /**
   * 행 변경 카운터 — 쓰기마다 서버가 +1 (캐시 검증·디버깅용).
   * 낙관적 잠금이 아니다: 쓰기 요청은 version을 보내지 않고 서버도 비교하지 않는다.
   * 동시 쓰기 수렴은 필드 단위 LWW(taskPatchSchema 참고)로 한다 — 409 없음.
   */
  version: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

const taskRangeEntries = {
  from: isoDateSchema,
  to: isoDateSchema,
};

/** `from ≤ to`이고 `to - from ≤ TASK_RANGE_MAX_DAYS`일 */
function checkTaskRange<T extends { from: string; to: string }>() {
  return v.check<T, string>(({ from, to }) => {
    const days = (Date.parse(to) - Date.parse(from)) / MS_PER_DAY;
    return days >= 0 && days <= TASK_RANGE_MAX_DAYS;
  }, `조회 기간은 from ≤ to이고 ${TASK_RANGE_MAX_DAYS}일 이하여야 합니다`);
}

export const taskRangeRequestSchema = v.pipe(v.object(taskRangeEntries), checkTaskRange());

/**
 * 메인(오늘) 화면 한 번의 조회로 주간 창의 태스크·프로젝트 라벨과
 * 동기화 커서(이 유저의 현재 sync seq)를 함께 내려준다.
 */
export const taskRangeResponseSchema = v.object({
  tasks: v.array(taskSchema),
  projects: v.array(projectSchema),
  cursor: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export const createTaskRequestSchema = v.object({
  /**
   * 생성 요청의 클라이언트 발급 ID(T066). 같은 ID로 다시 보내면 서버는 새로 만들지 않고 기존 행을 돌려준다 —
   * 커밋 뒤 응답 전에 Pod가 죽어 재시도해도 중복이 생기지 않는다. 그 사이 지워졌으면 404(TASK_NOT_FOUND)다.
   * 생략하면 서버가 ID를 만든다.
   */
  id: v.optional(idRequestSchema),
  title: taskTitleRequestSchema,
  projectId: v.optional(v.nullable(idRequestSchema), null),
  date: isoDateSchema,
  startAt: isoTimeSchema,
  durationMin: durationMinRequestSchema,
});

/**
 * 의도(intent) 기반 부분 업데이트 — 바꾸려는 필드만 보낸다.
 * 서버는 최신 행에 이 필드들만 적용하므로(필드 단위 LWW) 행 전체 덮어쓰기가 없고,
 * 같은 필드를 두 기기가 고치면 나중 의도가 이긴다. 409는 발생하지 않는다.
 */
export const taskPatchSchema = v.object({
  title: v.optional(taskTitleRequestSchema),
  projectId: v.optional(v.nullable(idRequestSchema)),
  date: v.optional(isoDateSchema),
  startAt: v.optional(isoTimeSchema),
  durationMin: v.optional(durationMinRequestSchema),
  status: v.optional(taskStatusSchema),
});

export const updateTaskRequestSchema = v.object({
  id: idRequestSchema,
  patch: v.pipe(
    taskPatchSchema,
    v.check((patch) => Object.values(patch).some((value) => value !== undefined), 'patch에 바꿀 필드가 최소 하나 필요합니다'),
  ),
});

/** 델타 동기화 — 커서(마지막으로 본 sync seq) 이후 바뀐 행을 seq 순으로 내려준다. tombstone 포함 */
export const syncChangesRequestSchema = v.object({
  cursor: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(SYNC_CURSOR_MAX)),
  limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(SYNC_CHANGES_LIMIT_MAX))),
});

export const taskChangeSchema = v.object({
  ...taskSchema.entries,
  syncSeq: v.pipe(v.number(), v.integer(), v.minValue(1)),
  deleted: v.boolean(),
});

export const projectChangeSchema = v.object({
  ...projectSchema.entries,
  syncSeq: v.pipe(v.number(), v.integer(), v.minValue(1)),
  deleted: v.boolean(),
});

export const syncChangesResponseSchema = v.object({
  tasks: v.array(taskChangeSchema),
  projects: v.array(projectChangeSchema),
  /** 다음 요청에 쓸 커서 — 데이터와 같은 스냅샷에서 정한 이 응답의 마지막 seq */
  cursor: v.pipe(v.number(), v.integer(), v.minValue(0)),
  hasMore: v.boolean(),
});

/** SSE 신호 채널 경로 — 데이터는 싣지 않고 "네 데이터 바뀜"만 알린다. 클라이언트는 신호를 받으면 델타를 당긴다 */
export const SYNC_EVENTS_PATH = '/sync/events';

export const SYNC_CHANGE_EVENT = 'change';
export const SYNC_ACCOUNT_CHANGED_EVENT = 'account-changed';

/** 단건 조회·삭제 요청 — 태스크 id만 */
export const taskIdRequestSchema = v.object({
  id: idRequestSchema,
});

export const createProjectRequestSchema = v.object({
  id: v.optional(idRequestSchema),
  name: v.pipe(storableTextSchema, v.trim(), v.minLength(1), v.maxLength(PROJECT_NAME_MAX_LENGTH)),
  color: projectColorSchema,
});

/** 프로젝트 상세(보드) 요청 — 프로젝트 id */
export const projectDetailRequestSchema = v.object({
  projectId: idRequestSchema,
});

/**
 * 프로젝트 목록 화면용 요약 — 프로젝트 라벨에 진행률(완료/전체 태스크 수)을 얹는다.
 * 카운트는 삭제되지 않은 태스크 기준이며 서버가 집계해 내려준다.
 */
export const projectSummarySchema = v.object({
  ...projectSchema.entries,
  totalCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  doneCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

export const projectListResponseSchema = v.object({
  projects: v.array(projectSummarySchema),
});

/** 프로젝트 상세 — 프로젝트 라벨과 그 프로젝트에 속한 태스크 전부(상태 무관) */
export const projectDetailResponseSchema = v.object({
  project: projectSchema,
  tasks: v.array(taskSchema),
});

export type TaskStatus = v.InferOutput<typeof taskStatusSchema>;
export type ProjectColor = v.InferOutput<typeof projectColorSchema>;
export type Project = v.InferOutput<typeof projectSchema>;
export type Task = v.InferOutput<typeof taskSchema>;
export type TaskRangeRequest = v.InferOutput<typeof taskRangeRequestSchema>;
export type TaskRangeResponse = v.InferOutput<typeof taskRangeResponseSchema>;
export type CreateTaskRequest = v.InferOutput<typeof createTaskRequestSchema>;
export type TaskPatch = v.InferOutput<typeof taskPatchSchema>;
export type UpdateTaskRequest = v.InferOutput<typeof updateTaskRequestSchema>;
export type SyncChangesRequest = v.InferOutput<typeof syncChangesRequestSchema>;
export type TaskChange = v.InferOutput<typeof taskChangeSchema>;
export type ProjectChange = v.InferOutput<typeof projectChangeSchema>;
export type SyncChangesResponse = v.InferOutput<typeof syncChangesResponseSchema>;
export type TaskIdRequest = v.InferOutput<typeof taskIdRequestSchema>;
export type CreateProjectRequest = v.InferOutput<typeof createProjectRequestSchema>;
export type ProjectDetailRequest = v.InferOutput<typeof projectDetailRequestSchema>;
export type ProjectSummary = v.InferOutput<typeof projectSummarySchema>;
export type ProjectListResponse = v.InferOutput<typeof projectListResponseSchema>;
export type ProjectDetailResponse = v.InferOutput<typeof projectDetailResponseSchema>;

/** 컬렉션 로딩 범위. 화면 이름 대신 서버 데이터의 조회 조건을 계약으로 둔다. */
export const taskScopeSchema = v.variant('kind', [
  v.pipe(v.object({ kind: v.literal('range'), ...taskRangeEntries }), checkTaskRange()),
  v.object({ kind: v.literal('task'), ...taskIdRequestSchema.entries }),
  v.object({ kind: v.literal('project'), ...projectDetailRequestSchema.entries }),
  v.object({ kind: v.literal('projects') }),
]);
export type TaskScope = v.InferOutput<typeof taskScopeSchema>;

// ── 패턴 인사이트 (T050) ─────────────────────────────────────────────
// 인사이트는 Task 컬렉션 범위가 아니라 서버 집계 Query다 — taskScopeSchema에 넣지 않는다.

const int0 = v.pipe(v.number(), v.integer(), v.minValue(0));

export const INSIGHT_PERIODS = [7, 28] as const;

export const taskInsightsRequestSchema = v.object({
  today: isoDateSchema, // 클라이언트 로컬 오늘
  days: v.picklist(INSIGHT_PERIODS),
});

const ratio = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
const rate = v.nullable(ratio); // 표본 0이면 null
const weekday = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)); // 0=월 … 6=일

export const TIME_BUCKETS = ['dawn', 'morning', 'afternoon', 'evening'] as const;
// dawn 00:00–04:59, morning 05:00–11:59, afternoon 12:00–17:59, evening 18:00–23:59 (start_at 기준)
const timeBucket = v.picklist(TIME_BUCKETS);

function insightOf<Kind extends string, Params extends v.ObjectEntries>(kind: Kind, params: Params) {
  return v.object({
    kind: v.literal(kind),
    severity: v.picklist(['critical', 'warning', 'positive']),
    params: v.object(params),
  });
}

// 문구는 웹 i18n이 kind + params로 조립한다 (서버는 문자열을 만들지 않는다)
export const insightSchema = v.variant('kind', [
  insightOf('overdue', { count: int0 }),
  insightOf('overload', { thresholdHours: v.number(), overloadRate: ratio, normalRate: ratio, days: int0 }),
  insightOf('weakTime', { bucket: timeBucket, rate: ratio, overallRate: ratio, bestBucket: timeBucket }),
  insightOf('weakWeekday', { weekday, rate: ratio, overallRate: ratio }),
  insightOf('longTask', { minutes: int0, longRate: ratio, shortRate: ratio }),
  insightOf('stalledProject', { projectId: v.string(), name: v.string(), rate: ratio }),
  insightOf('improving', { delta: v.number() }),
  insightOf('declining', { delta: v.number() }),
]);

export const taskInsightsResponseSchema = v.object({
  period: v.object({ from: isoDateSchema, to: isoDateSchema, days: v.picklist(INSIGHT_PERIODS) }),
  /** 표본 부족 — 지표 창 내 태스크 < 10 이면 true. 웹은 차트 대신 안내 상태를 보여준다 (overdue는 그래도 표시) */
  insufficient: v.boolean(),
  summary: v.object({
    plannedCount: int0,
    doneCount: int0,
    completionRate: rate,
    plannedMinutes: int0,
    doneMinutes: int0,
    /** 직전 동일 길이 기간 대비 완료율 차이(퍼센트포인트, -100..100). 직전 기간 표본 < 5면 null */
    completionRateDelta: v.nullable(v.number()),
  }),
  /** 창의 모든 날짜, 빈 날 포함, 오름차순 */
  daily: v.array(v.object({ date: isoDateSchema, plannedCount: int0, doneCount: int0, plannedMinutes: int0 })),
  /** 0=월 … 6=일, 길이 7 */
  byWeekday: v.array(
    v.object({
      weekday,
      plannedCount: int0,
      doneCount: int0,
      completionRate: rate,
    }),
  ),
  /** 길이 4, TIME_BUCKETS 순서 */
  byTimeBucket: v.array(
    v.object({ bucket: timeBucket, plannedCount: int0, doneCount: int0, completionRate: rate }),
  ),
  /** plannedCount desc, 프로젝트 없음은 projectId null */
  byProject: v.array(
    v.object({
      projectId: v.nullable(v.string()),
      name: v.nullable(v.string()),
      color: v.nullable(projectColorSchema),
      plannedCount: int0,
      doneCount: int0,
      completionRate: rate,
    }),
  ),
  /** severity 순(critical → warning → positive), 최대 5개 */
  insights: v.array(insightSchema),
  /** date < today && status != done, date asc, 최대 20개(count는 전체) */
  overdue: v.object({ count: int0, tasks: v.array(taskSchema) }),
});

export type TaskInsightsRequest = v.InferOutput<typeof taskInsightsRequestSchema>;
export type TaskInsightsResponse = v.InferOutput<typeof taskInsightsResponseSchema>;
export type Insight = v.InferOutput<typeof insightSchema>;
export type InsightKind = Insight['kind'];
export type InsightPeriod = (typeof INSIGHT_PERIODS)[number];
export type TimeBucket = (typeof TIME_BUCKETS)[number];
