import * as v from 'valibot';
import { idRequestSchema, isoDateRequestSchema, isoDateSchema, isoTimeSchema } from './fields';
import { projectSchema } from './project';
import { storableTextSchema } from './text';

export const TASK_STATUSES = ['todo', 'doing', 'done'] as const;
const taskStatusSchema = v.picklist(TASK_STATUSES);

// ── 입력 상한 (T051) — 저장소·CPU 남용을 막는 요청 스키마 경계값. 응답 스키마에는 걸지 않는다 ──
export const TASK_TITLE_MAX_LENGTH = 200;
/** 태스크 소요 시간 상한(분) — 하루 24시간 */
export const TASK_DURATION_MAX_MIN = 1440;
/** 날짜 범위 조회 상한 — `to - from`이 이 일수 이하여야 한다 */
export const TASK_RANGE_MAX_DAYS = 62;

const taskTitleRequestSchema = v.pipe(storableTextSchema, v.trim(), v.minLength(1), v.maxLength(TASK_TITLE_MAX_LENGTH));
const durationMinRequestSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(TASK_DURATION_MAX_MIN));

const MS_PER_DAY = 86_400_000;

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

export const taskRangeEntries = {
  from: isoDateRequestSchema,
  to: isoDateRequestSchema,
};

/** `from ≤ to`이고 `to - from ≤ TASK_RANGE_MAX_DAYS`일 */
export function checkTaskRange<T extends { from: string; to: string }>() {
  return v.check<T, string>(({ from, to }) => {
    const days = (Date.parse(to) - Date.parse(from)) / MS_PER_DAY;
    return days >= 0 && days <= TASK_RANGE_MAX_DAYS;
  }, `조회 기간은 from ≤ to이고 ${TASK_RANGE_MAX_DAYS}일 이하여야 합니다`);
}

export const taskRangeRequestSchema = v.pipe(v.object(taskRangeEntries), checkTaskRange());

export const createTaskRequestSchema = v.object({
  /**
   * 생성 요청의 클라이언트 발급 ID(T066). 같은 ID로 다시 보내면 서버는 새로 만들지 않고 기존 행을 돌려준다 —
   * 커밋 뒤 응답 전에 Pod가 죽어 재시도해도 중복이 생기지 않는다. 그 사이 지워졌으면 404(TASK_NOT_FOUND)다.
   * 생략하면 서버가 ID를 만든다.
   */
  id: v.optional(idRequestSchema),
  title: taskTitleRequestSchema,
  projectId: v.optional(v.nullable(idRequestSchema), null),
  date: isoDateRequestSchema,
  startAt: isoTimeSchema,
  durationMin: durationMinRequestSchema,
});

/**
 * 의도(intent) 기반 부분 업데이트 — 바꾸려는 필드만 보낸다.
 * 서버는 최신 행에 이 필드들만 적용하므로(필드 단위 LWW) 행 전체 덮어쓰기가 없고,
 * 같은 필드를 두 기기가 고치면 나중 의도가 이긴다. 409는 발생하지 않는다.
 */
const taskPatchSchema = v.object({
  title: v.optional(taskTitleRequestSchema),
  projectId: v.optional(v.nullable(idRequestSchema)),
  date: v.optional(isoDateRequestSchema),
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

/** 단건 조회·삭제 요청 — 태스크 id만 */
export const taskIdRequestSchema = v.object({
  id: idRequestSchema,
});

/** 프로젝트 상세 — 프로젝트 라벨과 그 프로젝트에 속한 태스크 전부(상태 무관) */
const projectDetailResponseSchema = v.object({
  project: projectSchema,
  tasks: v.array(taskSchema),
});

export type TaskStatus = v.InferOutput<typeof taskStatusSchema>;
export type Task = v.InferOutput<typeof taskSchema>;
export type TaskRangeRequest = v.InferOutput<typeof taskRangeRequestSchema>;
export type CreateTaskRequest = v.InferOutput<typeof createTaskRequestSchema>;
export type TaskPatch = v.InferOutput<typeof taskPatchSchema>;
export type UpdateTaskRequest = v.InferOutput<typeof updateTaskRequestSchema>;
export type ProjectDetailResponse = v.InferOutput<typeof projectDetailResponseSchema>;
