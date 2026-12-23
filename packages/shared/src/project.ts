import * as v from 'valibot';
import { idRequestSchema } from './fields';
import { storableTextSchema } from './text';

export const PROJECT_COLORS = ['blue', 'mint', 'violet', 'amber', 'pink', 'gray'] as const;
export const projectColorSchema = v.picklist(PROJECT_COLORS);

// ── 입력 상한 (T051) — 저장소·CPU 남용을 막는 요청 스키마 경계값. 응답 스키마에는 걸지 않는다 ──
export const PROJECT_NAME_MAX_LENGTH = 50;

export const projectSchema = v.object({
  id: v.string(),
  name: v.string(),
  color: projectColorSchema,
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

const projectListResponseSchema = v.object({
  projects: v.array(projectSummarySchema),
});

export type ProjectColor = v.InferOutput<typeof projectColorSchema>;
export type Project = v.InferOutput<typeof projectSchema>;
export type CreateProjectRequest = v.InferOutput<typeof createProjectRequestSchema>;
export type ProjectSummary = v.InferOutput<typeof projectSummarySchema>;
export type ProjectListResponse = v.InferOutput<typeof projectListResponseSchema>;
