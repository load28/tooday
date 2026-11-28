# T050 — 패턴 분석 대시보드 (인사이트 탭)

- 상태: 완료
- 생성: 2026-11-28
- 완료: 2026-11-28
- 작성: 투데이-기획 (스펙 확정본 v1)

## 배경

요구사항(관리자, 2026-11-28): 투데이 저장소에 대시보드 기능을 추가한다. **모바일 최적화가 전제**다.
목적은 **유저의 패턴 분석** — 유저가 스스로 무엇이 잘못됐는지, 뭘 해야 하는지 알고 **고칠 수 있게** 하는 것.

대상 저장소: `load28/tooday` (main @ 55867ec). 칸반형 일정 앱, RN WebView가 `apps/web`(TanStack Start)을 띄우고
`apps/bff`(Hono + tRPC, Kysely/Postgres·PGlite)가 데이터 API를 제공한다.

분석에 쓸 수 있는 데이터 (추가 수집 없이):
- `tasks`: `date`(로컬 YYYY-MM-DD), `start_at`(HH:mm), `duration_min`, `status`(todo/doing/done), `project_id`, `deleted_at`
  (`apps/bff/src/platform/db/schema.ts`)
- `projects`: `name`, `color`
- 기존 서버 집계 선례: `task.projects`의 `countsByProject` + 웹 `entities/task/summaries.ts`(서버 집계 Query, 액션·원격 변경 시 invalidate)

판단: "보여주기용 통계"가 아니라 **진단 → 원인 → 행동**이 한 화면에서 이어져야 목적을 충족한다.
그래서 대시보드는 ①요약 지표 ②**진단 카드(룰 기반 인사이트 + 권장 행동)** ③근거 차트 ④바로 고칠 수 있는 '밀린 일' 목록으로 구성한다.

## 작업 내용

### 1. 범위 결정 (확정)

| 항목 | 결정 | 기각한 대안 / 이유 |
| --- | --- | --- |
| 진입점 | 하단 탭바에 3번째 탭 **`인사이트`** (`/insights`, lucide `ChartColumn` 아이콘) | 설정/오늘 화면 안 섹션 — 발견성이 낮고 목적(스스로 점검)에 안 맞음 |
| 집계 위치 | **BFF 서버 집계** (`task.insights` 쿼리) | 클라이언트 집계 — 웹 DB는 범위 로딩이라 전체 기간 데이터가 없음. cache-policy의 "부분 로딩한 Task로 집계를 추정하지 않는다" 원칙 |
| 집계 구현 | 어댑터는 기간 내 행 조회만, 집계는 **순수 함수** `analyzeTaskPatterns()` (bff `modules/task/insights.ts`) | SQL GROUP BY — 룰이 많아 SQL이 복잡해지고 memory/sql 어댑터 이중 구현 부담. 순수 함수는 단위 테스트가 쉬움 |
| 분석 기간 | `7일` / `28일` 토글, 기본 **28일** | 90일 — 초기 유저는 데이터가 적고 모바일 차트 폭에 안 맞음 |
| 기간 경계 | 지표 창 = `[today - N, today - 1]` (**오늘 제외**). '밀린 일'만 `date < today` 전체 | 오늘 포함 시 아직 안 한 오늘 일정이 완료율을 왜곡 |
| 오늘 기준 | 클라이언트가 로컬 `today`(YYYY-MM-DD)를 입력으로 보냄 | 서버 시간대 추정 — 기존 range API도 로컬 날짜를 받음. 유저 TZ 저장 없음 |
| 차트 | **라이브러리 추가 없음** — 기존 `ProgressBar`/StyleX div 막대 | 차트 라이브러리 — 번들 증가, WebView 성능, 단순 막대로 충분 |
| 미루기(일정 이동) 추적 | **이번 범위 제외** (후속 태스크) | 변경 이력 컬럼·마이그레이션 필요. 현재 데이터로도 목적 달성 가능 |
| `completed_at` 사용 | 사용 안 함 | timestamptz라 로컬 날짜 변환에 유저 TZ 필요 |

### 2. 계약 (`packages/shared/src/task.ts`에 추가)

```ts
export const INSIGHT_PERIODS = [7, 28] as const;

export const taskInsightsRequestSchema = v.object({
  today: isoDateSchema,                       // 클라이언트 로컬 오늘
  days: v.picklist(INSIGHT_PERIODS),
});

const rate = v.nullable(v.pipe(v.number(), v.minValue(0), v.maxValue(1))); // 표본 0이면 null

export const TIME_BUCKETS = ['dawn', 'morning', 'afternoon', 'evening'] as const;
// dawn 00:00–04:59, morning 05:00–11:59, afternoon 12:00–17:59, evening 18:00–23:59 (start_at 기준)

export const INSIGHT_KINDS = ['overdue', 'overload', 'weakTime', 'weakWeekday', 'longTask', 'stalledProject', 'improving', 'declining'] as const;

export const insightSchema = v.object({
  kind: v.picklist(INSIGHT_KINDS),
  severity: v.picklist(['critical', 'warning', 'positive']),
  // 문구는 웹 i18n이 kind + params로 조립한다 (서버는 문자열을 만들지 않는다)
  params: v.record(v.string(), v.union([v.string(), v.number()])),
});

export const taskInsightsResponseSchema = v.object({
  period: v.object({ from: isoDateSchema, to: isoDateSchema, days: v.picklist(INSIGHT_PERIODS) }),
  /** 표본 부족 — 지표 창 내 태스크 < 10 이면 true. 웹은 차트 대신 안내 상태를 보여준다 (overdue는 그래도 표시) */
  insufficient: v.boolean(),
  summary: v.object({
    plannedCount: int0, doneCount: int0, completionRate: rate,
    plannedMinutes: int0, doneMinutes: int0,
    /** 직전 동일 길이 기간 대비 완료율 차이(퍼센트포인트, -100..100). 직전 기간 표본 < 5면 null */
    completionRateDelta: v.nullable(v.number()),
  }),
  daily: v.array(v.object({ date: isoDateSchema, plannedCount: int0, doneCount: int0, plannedMinutes: int0 })), // 창의 모든 날짜, 빈 날 포함, 오름차순
  byWeekday: v.array(v.object({ weekday: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6)), plannedCount: int0, doneCount: int0, completionRate: rate })), // 0=월 … 6=일, 길이 7
  byTimeBucket: v.array(v.object({ bucket: v.picklist(TIME_BUCKETS), plannedCount: int0, doneCount: int0, completionRate: rate })), // 길이 4, 위 순서
  byProject: v.array(v.object({ projectId: v.nullable(v.string()), name: v.nullable(v.string()), color: v.nullable(projectColorSchema), plannedCount: int0, doneCount: int0, completionRate: rate })), // plannedCount desc, 프로젝트 없음은 projectId null
  insights: v.array(insightSchema),           // severity 순(critical → warning → positive), 최대 5개
  overdue: v.object({ count: int0, tasks: v.array(taskSchema) }), // date < today && status != done, date asc, 최대 20개(count는 전체)
});
```
(`int0` = `v.pipe(v.number(), v.integer(), v.minValue(0))` — 파일 안 공용 상수로)

`taskScopeSchema`는 건드리지 않는다 (인사이트는 Task 컬렉션 범위가 아니라 집계 Query).

### 3. BFF

- 포트 `TaskStore`에 `listForInsights({ userId, from, to }): Promise<Task[]>` 추가 — `deleted_at IS NULL AND date BETWEEN from AND to`. memory·sql 어댑터 모두 구현 + `adapters.test.ts`에 케이스 추가.
  - 조회 범위 = 직전 기간 시작(`today - 2N`) ~ `today - 1`. '밀린 일'은 별도 `listOverdue({ userId, before: today, limit: 20 })` + 카운트 (기간 무관 전체).
- `modules/task/insights.ts`: 순수 함수 `analyzeTaskPatterns({ tasks, prevTasks, overdue, overdueCount, projects, today, days })` → 응답 객체. 날짜 연산은 문자열 YYYY-MM-DD 기준 유틸(UTC Date로 ±일 계산, TZ 무관).
- 라우터 `task.insights: protectedProcedure.input(taskInsightsRequestSchema).query(...)` — 캐시 `private, no-store`(기존 프라이빗 정책 그대로).
- 정의:
  - **완료** = `status === 'done'`. **계획** = 창 안의 태스크 전부. `doneMinutes` = 완료 태스크 `duration_min` 합.
  - 완료율 = done / planned, planned 0이면 null.

### 4. 진단 룰 (확정 — `insights.ts`에 상수로)

표본 기준: 비교 그룹은 각각 **최소 5개** 태스크가 있어야 룰을 평가한다. 격차 기준 **20%p**.

| kind | 조건 | severity | params | 권장 행동(웹 문구) |
| --- | --- | --- | --- | --- |
| `overdue` | overdueCount ≥ 1 | ≥5개면 critical, 아니면 warning | `count` | "지난 일정 N개가 끝나지 않았어요 → 아래 목록에서 오늘로 옮기거나 완료 처리하세요" |
| `overload` | 계획 분 합 > **480분(8h)** 인 날이 ≥2일, 그 날들의 완료율이 나머지 날보다 ≥20%p 낮음 | warning | `thresholdHours`, `overloadRate`, `normalRate`, `days` | "하루 8시간 넘게 잡은 날은 완료율이 X%로 떨어져요 → 하루 계획을 8시간 이하로 줄여보세요" |
| `weakTime` | 표본 5개 이상인 시간대가 2개 이상일 때만 평가. 아래 네 조건을 모두 만족: 최저 ≤ 전체 − 20%p, 최고 − 최저 ≥ 20%p, 최저 ≠ 최고 시간대, 최고 ≥ 전체 | warning | `bucket`, `rate`, `overallRate` | "저녁 일정 완료율이 X%예요 → 중요한 일은 완료율이 가장 높은 {bestBucket}로 옮겨보세요" (`bestBucket`도 params) |
| `weakWeekday` | 가장 낮은 요일 완료율이 전체보다 ≥20%p 낮음 | warning | `weekday`, `rate`, `overallRate` | "금요일 완료율이 X%예요 → 그날은 일정을 가볍게 잡아보세요" |
| `longTask` | `duration_min ≥ 90` 그룹 완료율이 `< 90` 그룹보다 ≥20%p 낮음 | warning | `minutes`(90), `longRate`, `shortRate` | "90분 이상 일정은 완료율이 X%예요 → 60분 이하로 쪼개보세요" |
| `stalledProject` | 프로젝트별 planned ≥5 && 완료율 < 40% (가장 낮은 1개만) | warning | `projectId`, `name`, `rate` | "'{name}' 진행이 멈춰 있어요(X%) → 다음 할 일 하나만 오늘에 넣어보세요" (탭 시 `/projects/$projectId`) |
| `improving` | completionRateDelta ≥ +10 | positive | `delta` | "지난 기간보다 완료율이 N%p 올랐어요 — 지금 패턴을 유지하세요" |
| `declining` | completionRateDelta ≤ -10 | warning | `delta` | "지난 기간보다 완료율이 N%p 떨어졌어요 — 위 진단부터 확인해 보세요" |

- `insufficient === true` 이면 `overdue`만 평가한다.
- 진단이 하나도 없고 표본 충분 → 웹은 "특별한 문제 패턴이 없어요" 긍정 상태.
- 정렬: severity → 위 표 순서. 최대 5개.

### 5. Web

- 라우트: `routes/_app/_tabs/insights/route.tsx` (배선만). 탭바 `-app-tab-bar.tsx`의 `TAB_PATH`에 `insights: '/insights'` 추가, 순서 today → projects → insights.
- feature: `features/insights/` — `insights-screen.tsx`, `insights-screen.styles.ts`, 기간 토글은 페이지 Store(Provider 범위 Atom, T044 패턴), 섹션 컴포넌트 분리 가능.
- 데이터: `entities/task/`에 `insights.ts` — `summaries.ts`와 같은 서버 집계 Query 패턴. queryKey는 `trpc.task.insights.queryKey(input)`. **업무 액션 성공 시·원격 변경(delta 적용) 시 invalidate** (`invalidateSummaries` 옆에 함께 — 이름은 `invalidateAggregates` 등으로 묶어도 됨).
- '밀린 일' 행 액션: **`오늘로`** 버튼(기존 업무 액션으로 `date = today` 패치)과 **완료** 체크(status `done`). 행 탭 → `/tasks/$taskId`. 새 API 만들지 않는다.
- 문구: 전부 `shared/i18n/ko.ts`에 `insights.*` 키로 (하드코딩 금지, T013). 퍼센트는 정수 반올림.

화면 구성 (위→아래, 단일 컬럼 스크롤):
1. AppBar "인사이트" + 기간 세그먼트(`7일` | `28일`) — Chip 2개.
2. **요약 카드**: 완료율 큰 숫자 + 직전 기간 대비 ▲/▼ N%p, 보조줄 "계획 N개 · 완료 N개 · 완료 시간 Nh".
3. **진단 카드 목록** (핵심): severity 색 점(Dot) + 제목 1줄 + 권장 행동 1–2줄. `overdue`는 탭 시 4번 섹션으로 스크롤, `stalledProject`는 프로젝트 상세로 이동.
4. **밀린 일** 섹션: 최대 20개 행(제목·원래 날짜·프로젝트 점) + `오늘로`/완료. 21개 이상이면 "외 N개".
5. **근거 차트**: ① 일별 완료 막대(7일=7개, 28일=28개 얇은 막대, 가로 스크롤 금지 → 폭에 맞춰 flex) ② 시간대별 완료율 가로 막대 4줄 ③ 요일별 완료율 가로 막대 7줄 ④ 프로젝트별 완료율(ProgressBar) 상위 5개.
6. 로딩: Spinner/스켈레톤, 에러: 기존 에러 표면 패턴(T049/T020과 같은 방식).
7. `insufficient`: 2·5 대신 "일정이 10개 이상 쌓이면 패턴을 분석해 드려요" 안내 + 4(밀린 일)는 표시.

### 6. 모바일 최적화 (필수 기준)

- 기준 폭 **360px**에서 가로 스크롤·잘림 없음, 최대 폭은 기존 Screen 컨테이너를 따른다.
- 터치 타깃 **최소 44×44px** (오늘로·완료·기간 칩·진단 카드).
- safe-area(하단 탭바와 겹침 없음), 기존 `Screen`/`_tabs` 레이아웃 사용.
- 디자인 토큰만 사용(`styles/tokens.stylex.ts`), shared/ui 관리 속성은 `sx`로 덮지 않음(ui-styling.md).
- 차트 막대는 CSS만, 애니메이션 있으면 `prefers-reduced-motion` 존중.
- 막대에 `aria-label`(예: "저녁 완료율 32%")로 숫자 접근성 확보.
- 탭 전환 시 캐시 유지(T029) — 재진입에 빈 화면 깜빡임 없음.


### 7. 병렬 작업 단위 (v1.1, 2026-11-28 추가)

브랜치: 통합 브랜치 `feat/t050-insights`(main에서 분기). 각 단위는 `feat/t050-<unit>` 브랜치 → 통합 브랜치로 PR. 최종 PR은 통합 브랜치 → main (통합 담당). 커밋은 모두 `(T050)`.

**0단계 (선행, 통합 담당, 30분 이내)**: 2절 계약을 `packages/shared/src/task.ts`에 그대로 추가 + 타입 export(`TaskInsightsRequest`, `TaskInsightsResponse`, `Insight`, `InsightKind`, `InsightPeriod`, `TimeBucket`)만 커밋해 통합 브랜치에 push. 이후 계약 변경은 기획 승인 + 통합 담당만 한다.

| 단위 | 담당 범위 | 산출 인터페이스 | 의존 |
| --- | --- | --- | --- |
| **A. 데이터/분석 (BFF)** | 3·4절 전부: 포트 `listForInsights`/`listOverdue`(개수 함께 반환, `countOverdue` 불필요), memory·sql 어댑터 + 테스트, `modules/task/insights.ts` `analyzeTaskPatterns` + 룰 단위 테스트, 라우터 `task.insights` | tRPC `task.insights(TaskInsightsRequest) → TaskInsightsResponse` | 0단계 계약만 |
| **B. 웹 연동** | `entities/task/insights.ts`(서버 집계 Query, `summaries.ts` 패턴, invalidate를 액션·delta 경로에 연결), `features/insights/insights-screen.tsx`(컨테이너: 기간 Store + 쿼리 + 오늘로/완료 액션 → `InsightsView`에 props 전달), 라우트 `_tabs/insights/route.tsx`, 탭바 3번째 탭, `nav.insights` i18n 키 | `useTaskInsights({ today, days })` 훅, 컨테이너 | 0단계 계약, C의 `InsightsView` props 타입(아래 고정), A는 실제 연결 테스트 때만 |
| **C. 모바일 UI** | `features/insights/insights-view.tsx` + 하위 섹션 컴포넌트 + `*.styles.ts`, `insights.*` i18n 문구(진단 kind별 제목·행동 문구 포함), 5·6절 화면/모바일 기준, 픽스처 `insights.fixtures.ts`(충분/부족/진단없음/밀린일 21개 4종) | `InsightsView` (순수 표현 컴포넌트, 데이터 fetch·액션 import 금지) | 0단계 계약만 |

`InsightsView` props (고정 계약, B·C 공통):

```ts
export interface InsightsViewProps {
  status: 'pending' | 'error' | 'success';
  data: TaskInsightsResponse | undefined;   // success일 때 존재
  period: InsightPeriod;                    // 7 | 28
  onPeriodChange(period: InsightPeriod): void;
  onRetry(): void;
  onMoveToToday(taskId: string): void;      // 밀린 일 '오늘로'
  onComplete(taskId: string): void;         // 밀린 일 완료
  pendingTaskIds: ReadonlySet<string>;      // 액션 진행 중 행 — 버튼 비활성
  onOpenTask(taskId: string): void;         // 행 탭 → /tasks/$taskId
  onOpenProject(projectId: string): void;   // stalledProject 카드 탭
}
```
- 내비게이션은 C가 직접 하지 않고 콜백으로 받는다(B가 라우터 연결). `overdue` 카드 → 밀린 일 섹션 스크롤은 View 내부 처리.
- i18n: C가 `insights.*`, B가 `nav.insights`만 추가 — `ko.ts` 충돌 시 통합 담당이 병합.
- 머지 순서: 0 → (A, B, C 병렬) → C → B → A 순으로 통합 브랜치에 머지, 통합 담당이 실제 BFF 연결 상태에서 360px 스크린샷 + lint:deps/typecheck/test 확인 후 main PR.
- 역할 (v1.4 최종): **개발-1 = 0단계 + B + 통합**, **개발-2 = A**, **개발-3 = C**. 브랜치(최종, 관리자 확정): 통합 `feat/t050-insights`, A `feat/t050-data`(개발-2), B `feat/t050-web`(개발-1), C `feat/t050-ui`(개발-3).

## 완료 기준

- [x] `task.insights` 계약·라우터·어댑터(memory/sql) 구현, 프라이빗 no-store
- [x] `analyzeTaskPatterns` 단위 테스트: 각 룰 발동/미발동 경계(5개 표본, 20%p, 480분, 90분, 40%, ±10%p), insufficient, 빈 날 포함 daily, 오늘 제외, 삭제 태스크 제외, 타 유저 격리
- [x] 인사이트 탭 + 화면 섹션 1–7 구현, 문구 i18n
- [x] '밀린 일'에서 오늘로/완료 → 목록·지표가 갱신(invalidate)됨
- [x] 다른 기기 변경(delta) 후 인사이트 갱신
- [x] 360px 뷰포트 스크린샷으로 레이아웃 확인(가로 스크롤 없음, 44px 타깃)
- [x] `bun run lint:deps` / typecheck / test 통과, 기존 테스트 깨짐 없음
- [x] 커밋 제목 끝 `(T050)`, 태스크 문서·인덱스 갱신 (git-commits.md)

## 범위 밖 (후속)

- 일정 미루기(날짜 이동) 횟수 추적 — 변경 이력 컬럼 필요
- 푸시/주간 리포트 알림, 목표 설정, 90일 이상 기간
- design-guide 프로토타입 반영

## 대화 기록

> **관리자**: 팀 출범합니다. 요구사항: 투데이(today) 저장소에 대시보드 기능을 추가한다. 모바일 최적화가 전제다. 목적은 유저의 패턴 분석으로, 유저가 스스로 무엇이 잘못됐는지, 뭘 해야 하는지 알고 고칠 수 있게 하는 것이다. (저장소는 GitHub load28 계정의 투데이 저장소로 추정, 직접 확인할 것)
>
> 역할: @투데이-기획 은 저장소를 파악해 스펙을 작성해 여기에 공유, @투데이-개발 은 스펙대로 구현하고 모호하면 기획에게 질문, @투데이-리뷰 는 구현을 요구사항·스펙 기준으로 리뷰, 개발은 리뷰를 검토해 수정. 사용자에게 되묻지 말고 요구사항과 스펙만 보고 스스로 판단하세요. 리뷰 승인까지 끝나면 결과(PR 링크 등)를 이 방에 올려주세요. 기획봇부터 시작해 주세요.

## 작업 로그

- 2026-11-28: 스펙 v1 작성 (투데이-기획).
- 2026-11-28: v1.5 — 경계값은 전부 '이상'(%p는 소수 1자리 반올림 후 비교). weakTime에 최고-최저 ≥20%p, 최저≠최고, 최고 ≥ 전체 조건 추가(전체보다 낮은 시간대를 권하던 버그 방지). 밀린 일 점: projectId null이면 회색, byProject에 있으면 그 색, 없으면 점 없음. 타이포 토큰 `hero`(40px/700/-0.03em/48px) 추가. 완료 버튼은 평소 빈 원.
- 2026-11-28: v1.4 — 브랜치 소문자 최종(관리자), 봇 이름 번호식 반영, `listOverdue`가 개수 반환. 0단계 계약 `246ef59`.
- 2026-11-28: v1.3 — 관리자가 A 전담 봇(투데이-개발-데이터)을 추가해 v1.1 배분으로 되돌림. 브랜치 소문자 통일.
- 2026-11-28: v1.2 — 투데이-개발이 A(데이터/분석)+통합, B·C는 추가 봇. 계약은 2절 고정본을 0단계로 먼저 push.
- 2026-11-28: v1.1 — 관리자 요청으로 병렬 작업 단위(A/B/C)·인터페이스·머지 순서 추가 (7절).
- 2026-11-28: 통합(개발-1) — `feat/t050-insights`에 C(#54) → B(#53) → A(#52) 순 스쿼시 머지. B는 C 스텁 커밋을 빼고 리베이스해 C의 `insights-view.tsx`를 유지. `router.tsx`의 임시 타입 단언을 지우고 `rpc.task.insights`로 직접 호출, 밀린 일 완료 버튼에 행 제목 `aria-describedby` 연결(+테스트), 스펙 v1.5 반영. 검증: typecheck(전 패키지)·biome·lint:deps·web vitest·bff bun test·build 통과. 실제 BFF(PGlite)+web 프로덕션 빌드를 360px 헤드리스 브라우저로 확인 — 28일/7일/빈 상태/표본 부족/오늘로 후 재조회/탭바 모두 `scrollWidth ≤ 360`, 44px 미만 인터랙티브 요소 없음. 외부 변경(SSE→delta) 후 인사이트 재조회 확인.
