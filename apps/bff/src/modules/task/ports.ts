import type {
  CreateProjectRequest,
  CreateTaskRequest,
  Project,
  ProjectChange,
  SyncChangesResponse,
  Task,
  TaskChange,
  TaskPatch,
  TaskRangeRequest,
  TaskRangeResponse,
  TaskScope,
} from '@tooday/shared';

export interface CreateProjectInput extends CreateProjectRequest {
  userId: string;
}

export interface CreateTaskInput extends CreateTaskRequest {
  userId: string;
}

export interface ListTasksRangeInput extends TaskRangeRequest {
  userId: string;
}

/** 의도 기반 부분 업데이트 — patch에 담긴 필드만 최신 행에 적용한다 (필드 단위 LWW) */
export interface UpdateTaskInput {
  userId: string;
  id: string;
  patch: TaskPatch;
}

/**
 * 델타 동기화 — cursor(마지막으로 본 sync seq) 이후의 변경.
 * cursor가 정리된 tombstone의 seq보다 이르면(0 제외) SYNC_CURSOR_EXPIRED를 던진다 (T052 C).
 */
export interface ListChangesInput {
  userId: string;
  cursor: number;
  limit?: number;
}

export interface ChangeWindow {
  userId: string;
  cursor: number;
  upTo: number;
}

/** 소유자 스코프의 단건 참조 — 조회·삭제·프로젝트 필터에서 재사용 */
export interface TaskRefInput {
  userId: string;
  id: string;
}

export interface ListTasksByProjectInput {
  userId: string;
  projectId: string;
}

/** 인사이트 집계용 기간 조회 — 'YYYY-MM-DD' 양 끝 포함, 삭제 제외 */
export interface ListTasksForInsightsInput {
  userId: string;
  from: string;
  to: string;
}

/** 밀린 일 — before 이전 날짜의 미완료 태스크 (기간 무관) */
export interface ListOverdueInput {
  userId: string;
  /** 'YYYY-MM-DD' exclusive — 보통 클라이언트 로컬 오늘 */
  before: string;
  limit: number;
}

export interface OverdueTasks {
  /** date asc, startAt asc로 최대 limit개 */
  tasks: Task[];
  /** limit과 무관한 전체 개수 */
  count: number;
}

/** 프로젝트별 태스크 집계 — 목록 화면의 진행률(완료/전체)에 쓴다 (삭제 제외) */
export interface ProjectTaskCounts {
  projectId: string;
  total: number;
  done: number;
}

export interface ProjectStore {
  listByUser(userId: string): Promise<Project[]>;
  findById(input: { userId: string; id: string }): Promise<Project | null>;
  /** 같은 id의 재시도면 새로 만들지 않고 지금의 행을 돌려준다. 그 행이 남의 것이거나 삭제됐으면 PROJECT_NOT_FOUND */
  create(input: CreateProjectInput): Promise<{ project: Project; syncSeq: number }>;
  changesSince(window: ChangeWindow): Promise<ProjectChange[]>;
}

export interface TaskStore {
  listRange(input: ListTasksRangeInput): Promise<Task[]>;
  /** 소유자가 아니거나 없는(또는 삭제된) 태스크면 null */
  findById(input: TaskRefInput): Promise<Task | null>;
  /** 프로젝트 상세(보드)용 — 그 프로젝트의 삭제되지 않은 태스크 전부(상태 무관) */
  listByProject(input: ListTasksByProjectInput): Promise<Task[]>;
  /** 프로젝트별 완료/전체 태스크 수 — 프로젝트 없는(project_id null) 태스크는 제외 */
  countsByProject(userId: string): Promise<ProjectTaskCounts[]>;
  /** 인사이트 집계 원본 — 삭제되지 않은 태스크 중 date BETWEEN from AND to (상태 무관) */
  listForInsights(input: ListTasksForInsightsInput): Promise<Task[]>;
  /** 밀린 일 — 삭제되지 않았고 date < before && status != 'done'. 목록은 limit개, count는 전체 */
  listOverdue(input: ListOverdueInput): Promise<OverdueTasks>;
  /** 같은 id의 재시도면 새로 만들지 않고 지금의 행을 돌려준다. 그 행이 남의 것이거나 삭제됐으면 TASK_NOT_FOUND */
  create(input: CreateTaskInput): Promise<Task>;
  /** 소유자가 아니거나 없는(또는 삭제된) 태스크면 TASK_NOT_FOUND — 바꾼 것이 없는 쓰기는 sync seq를 쓰지 않는다 */
  update(input: UpdateTaskInput): Promise<Task>;
  /** 소프트 삭제 — tombstone으로 델타에 실린다. 이미 지운 내 태스크면 그대로 성공하고, 소유자가 아니거나 없는 태스크면 TASK_NOT_FOUND */
  remove(input: TaskRefInput): Promise<void>;
  changesSince(window: ChangeWindow): Promise<TaskChange[]>;
  /** 유저의 현재 sync seq — 클라이언트의 초기 커서 */
  syncCursor(userId: string): Promise<number>;
}

/** 데이터와 커서를 같은 스냅샷에서 읽는 연산. 트랜잭션은 어댑터가 소유한다. */
export interface TaskSyncReader {
  snapshot(input: { userId: string; scope: TaskScope }): Promise<TaskRangeResponse>;
  range(input: ListTasksRangeInput): Promise<TaskRangeResponse>;
  changes(input: ListChangesInput): Promise<SyncChangesResponse>;
}

/** tombstone 정리 한 배치 (T052 C) */
export interface PruneTombstonesInput {
  /** 이 시각보다 먼저 삭제된 tombstone만 */
  deletedBefore: Date;
  /** 테이블별 이번 배치 최대 행 수 */
  limit: number;
}

export interface PruneTombstonesResult {
  tasks: number;
  projects: number;
}

/**
 * 오래된 tombstone(태스크·프로젝트)을 하드 삭제하고, 사용자별로 지운 최대 seq를
 * sync_pruned_seq에 올린다. 삭제와 seq 갱신은 원자적이다 — 델타 읽기가 둘 중 하나만 보지 않게.
 */
export interface TombstonePruner {
  pruneTombstones(input: PruneTombstonesInput): Promise<PruneTombstonesResult>;
}
