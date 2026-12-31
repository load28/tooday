import * as v from 'valibot';
import { projectDetailRequestSchema, projectSchema } from './project';
import { checkTaskRange, taskIdRequestSchema, taskRangeEntries, taskSchema } from './task';

/** 동기화 커서 상한 — JS 안전 정수 범위 밖 값은 DB bigint 비교에서 정밀도를 잃는다 */
export const SYNC_CURSOR_MAX = Number.MAX_SAFE_INTEGER;
export const SYNC_CHANGES_LIMIT_MAX = 1000;

/** 컬렉션 로딩 범위. 화면 이름 대신 서버 데이터의 조회 조건을 계약으로 둔다. */
export const taskScopeSchema = v.variant('kind', [
  v.pipe(v.object({ kind: v.literal('range'), ...taskRangeEntries }), checkTaskRange()),
  v.object({ kind: v.literal('task'), ...taskIdRequestSchema.entries }),
  v.object({ kind: v.literal('project'), ...projectDetailRequestSchema.entries }),
  v.object({ kind: v.literal('projects') }),
]);
export type TaskScope = v.InferOutput<typeof taskScopeSchema>;

/**
 * 메인(오늘) 화면 한 번의 조회로 주간 창의 태스크·프로젝트 라벨과
 * 동기화 커서(이 유저의 현재 sync seq)를 함께 내려준다.
 */
export const taskRangeResponseSchema = v.object({
  tasks: v.array(taskSchema),
  projects: v.array(projectSchema),
  cursor: v.pipe(v.number(), v.integer(), v.minValue(0)),
});

/** 델타 동기화 — 커서(마지막으로 본 sync seq) 이후 바뀐 행을 seq 순으로 내려준다. tombstone 포함 */
export const syncChangesRequestSchema = v.object({
  cursor: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(SYNC_CURSOR_MAX)),
  limit: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(SYNC_CHANGES_LIMIT_MAX))),
});

const taskChangeSchema = v.object({
  ...taskSchema.entries,
  syncSeq: v.pipe(v.number(), v.integer(), v.minValue(1)),
  deleted: v.boolean(),
});

const projectChangeSchema = v.object({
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
export const SYNC_CONNECTION_PARAM = 'connection';

export const SYNC_CHANGE_EVENT = 'change';
export const SYNC_ACCOUNT_CHANGED_EVENT = 'account-changed';
export const SYNC_PING_EVENT = 'ping';
export const SYNC_PING_INTERVAL_MS = 25_000;

export type TaskRangeResponse = v.InferOutput<typeof taskRangeResponseSchema>;
export type SyncChangesRequest = v.InferOutput<typeof syncChangesRequestSchema>;
export type TaskChange = v.InferOutput<typeof taskChangeSchema>;
export type ProjectChange = v.InferOutput<typeof projectChangeSchema>;
export type SyncChangesResponse = v.InferOutput<typeof syncChangesResponseSchema>;
