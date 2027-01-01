import type {
  CreateProjectRequest,
  CreateTaskRequest,
  Project,
  ProjectListResponse,
  SyncChangesRequest,
  SyncChangesResponse,
  Task,
  TaskInsightsRequest,
  TaskInsightsResponse,
  TaskScope,
  TaskSnapshotResponse,
  UpdateTaskRequest,
} from '@tooday/shared';

/**
 * 델타 커서가 서버의 tombstone 정리 범위보다 이르다(T052 C, 서버 412 SYNC_CURSOR_EXPIRED).
 * 지워진 삭제를 델타로 받을 수 없으므로 캐시는 스냅샷부터 다시 받는다. 전송 구현이 이 에러로 바꿔 던진다.
 */
export class SyncCursorExpiredError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('동기화 커서가 만료되었습니다.', options);
    this.name = 'SyncCursorExpiredError';
  }
}

export class AccountChangedError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('세션의 계정이 바뀌었습니다.', options);
    this.name = 'AccountChangedError';
  }
}

export type CreateTaskInput = CreateTaskRequest & { id: string };
export type CreateProjectInput = CreateProjectRequest & { id: string };

/** 인증·URL·tRPC는 조립 층이 제공한다. 도메인 계층은 전송 구현을 모른다. */
export interface TaskTransport {
  snapshot(scope: TaskScope, signal: AbortSignal): Promise<TaskSnapshotResponse>;
  /** 커서가 만료됐으면 SyncCursorExpiredError를 던진다 */
  changes(request: SyncChangesRequest, signal: AbortSignal): Promise<SyncChangesResponse>;
  update(input: UpdateTaskRequest, signal: AbortSignal): Promise<{ task: Task }>;
  create(input: CreateTaskInput, signal: AbortSignal): Promise<{ task: Task }>;
  remove(id: string, signal: AbortSignal): Promise<{ id: string }>;
  createProject(input: CreateProjectInput, signal: AbortSignal): Promise<{ project: Project; syncSeq: number }>;
  /** 변경 신호는 데이터가 아니다. 재연결에서도 listener를 호출해야 한다. */
  subscribe(listener: () => void): () => void;
  /** 서버가 계산한 전체 프로젝트 집계. */
  summaries(signal: AbortSignal): Promise<ProjectListResponse>;
  /** 서버가 계산한 패턴 인사이트. 입력의 today는 클라이언트 로컬 날짜다. */
  insights(input: TaskInsightsRequest, signal: AbortSignal): Promise<TaskInsightsResponse>;
}
