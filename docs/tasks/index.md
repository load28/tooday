# 태스크 인덱스

모든 작업은 태스크 문서로 관리한다. 이 파일은 각 태스크 파일을 참조해 상태를
표시하는 인덱스다 — **상태의 진실은 각 태스크 파일 머리의 `상태` 필드**이고,
이 표는 그것을 반영한다.

## 관리 규칙

1. **작업은 무조건 태스크 파일로 시작한다.** 새 지시를 받으면 코드를 만지기 전에
   [\_template.md](_template.md)를 복사해 태스크 파일부터 만든다.
2. **하나의 태스크 = 하나의 파일.** 파일명은 `T###-슬러그.md` (번호는 인덱스의
   마지막 번호 + 1).
3. **문맥을 위해 해당 대화 전체를 파일에 기록한다.** 태스크를 만들었거나 방향을
   바꾼 대화를 「대화 기록」 섹션에 남긴다 — **요약하지 않고 사용자 발화와
   어시스턴트 응답 모두 원문 그대로** (무관한 부분만 `[중략]` 가능). 진행 중
   새 대화가 생기면 append 한다.
4. **완료 여부로 관리한다.** 상태는 `대기 → 진행중 → 완료` 세 가지. 완료 시
   태스크 파일에 완료일을 기입하고 이 인덱스의 표를 갱신한다 — 가능하면 그 태스크의
   커밋 안에서 함께 한다. **커밋 해시는 문서에 기입하지 않는다**: 커밋 메시지의
   `(T0XX)`로 매핑돼 `git log --grep=T0XX`로 찾는다. 완료 태스크는 지우지 않는다 —
   기록이 곧 이력이다.
5. **작업 로그**에 무엇을 했고 어떻게 검증했는지(lint/typecheck/test) 커밋 단위로 남긴다.
6. **커밋은 태스크 단위로 하고, 커밋 제목 끝에 `(T0XX)`로 태스크 번호를 명시한다** —
   절대 규칙. 상세는 [conventions/git-commits.md](../conventions/git-commits.md).

## 태스크

| # | 태스크 | 우선순위 | 상태 |
| --- | --- | --- | --- |
| T001 | [feature 간 직접 import 제거 + web-no-cross-feature 규칙](T001-web-cross-feature-boundary.md) | 높음 | ✅ 완료 |
| T002 | [FSD entities 레이어 부분 도입](T002-fsd-entities-layer.md) | 높음 | ✅ 완료 |
| T003 | [태스크 문서 관리 체계 구축](T003-task-docs-system.md) | 높음 | ✅ 완료 |
| T004 | [version 필드의 삼자 모순 정리](T004-version-field-contradiction.md) | 높음 | ✅ 완료 |
| T005 | [BFF user 모듈 수직 슬라이스 정상화](T005-bff-user-module-slice.md) | 높음 | ✅ 완료 |
| T006 | [폼 인프라 통일](T006-unify-form-infra.md) | 높음 | ✅ 완료 |
| T007 | [낙관적 업데이트 중복 제거 + 캐시 정책 컨벤션](T007-optimistic-update-dedup.md) | 중간 | ✅ 완료 |
| T008 | [디자인 시스템 컨벤션 위반 2건 수정](T008-design-system-violations.md) | 중간 | ✅ 완료 |
| T009 | [공유 프리미티브 추출 + 매직 값 토큰화](T009-shared-primitives-extraction.md) | 중간 | ✅ 완료 |
| T010 | [BFF 잔여 정리 (pub 계약·config·SSE 401·sync 위치)](T010-bff-cleanups.md) | 중간 | ✅ 완료 |
| T011 | [tRPC 프로시저 경로 문자열 하드코딩 제거](T011-trpc-path-strings.md) | 낮음 | ✅ 완료 |
| T012 | [SSE 클라이언트 auth 경로 정리](T012-sse-client-auth.md) | 낮음 | ✅ 완료 |
| T013 | [i18n 우회 문자열 이관](T013-i18n-bypasses.md) | 낮음 | ✅ 완료 |
| T014 | [design-guide 토큰 드리프트 해소](T014-design-guide-token-drift.md) | 낮음 | ➖ 미처리 (종결) |
| T015 | [날짜 라벨 포맷 shared/time.ts로 집중화](T015-date-format-centralize.md) | 낮음 | ✅ 완료 |
| T016 | [소소한 통일 (캐스트 가드·내비게이션 API)](T016-minor-consistency.md) | 낮음 | ✅ 완료 |
| T017 | [동기화 읽기 스냅샷 일관성 (영구 유실 버그)](T017-sync-read-snapshot-consistency.md) | 높음 | ✅ 완료 |
| T018 | [리프레시 토큰 회전 원자성](T018-refresh-rotation-atomicity.md) | 높음 | ✅ 완료 |
| T019 | [BFF 운영 견고화 (config 검증·장애 가시성)](T019-bff-operational-hardening.md) | 중간 | ⬜ 대기 |
| T020 | [낙관적 뮤테이션 에러 표면화 + 라우트 에러 경계](T020-mutation-error-surfaces.md) | 중간 | ⬜ 대기 |
| T021 | [계약 단일 선언 잔여 (드리프트 봉인)](T021-contract-single-declaration.md) | 중간 | ✅ 완료 |
| T022 | [계약·동기화 테스트 공백](T022-contract-test-gaps.md) | 중간 | ⬜ 대기 |
| T023 | [웹 잔여 공통화·정리 (폼 조각·중복 레이아웃)](T023-web-shared-scaffolds.md) | 낮음 | ⬜ 대기 |
| T024 | [디자인 토큰 위생 (토큰 계층 정합·잔여 매직 값)](T024-design-token-hygiene.md) | 낮음 | ⬜ 대기 |
| T025 | [비활성 룩을 opacity에서 전용 중립 토큰으로 교체](T025-disabled-token-neutralize.md) | 중간 | ✅ 완료 |
| T026 | [PGlite 데이터 디렉토리 부모 미생성으로 BFF 기동 실패](T026-pglite-datadir-mkdir.md) | 높음 | ✅ 완료 |
| T027 | [Panda 커스텀 레시피가 내장 패턴 이름과 충돌 (config 경고)](T027-panda-recipe-pattern-name-collision.md) | 낮음 | ✅ 완료 |
| T028 | [커밋 컨벤션 신설 — 태스크 단위 + 태스크 번호](T028-commit-convention-task-number.md) | 높음 | ✅ 완료 |
| T029 | [탭 전환 빈 화면·멈칫 제거 (클라이언트 캐시 수명 정상화)](T029-web-cache-lifetime.md) | 높음 | ✅ 완료 |
| T030 | [탭바를 레이아웃으로 호이스팅 (탭 전환 시 탭바 유지)](T030-tab-bar-layout-hoist.md) | 중간 | ✅ 완료 |
| T031 | [세션 프로브(user.me) optional-auth — 익명 200+null, 무효 401](T031-session-probe-optional-auth.md) | 높음 | ✅ 완료 |
| T032 | [로그아웃 UI (설정 화면 셸) 신설](T032-web-logout-settings.md) | 중간 | ✅ 완료 |
| T033 | [z-index 매직넘버를 Panda overlay 토큰으로](T033-zindex-overlay-token.md) | 낮음 | ✅ 완료 |
| T034 | [카드 press 피드백을 scale에서 state-layer로](T034-card-press-state-layer.md) | 중간 | ✅ 완료 |
| T035 | [버튼 TDS식 hover/press (framer-motion 스프링)](T035-button-tds-press-hover.md) | 중간 | ✅ 완료 |
| T036 | [Panda CSS → vanilla-extract 마이그레이션](T036-panda-to-vanilla-extract.md) | 중간 | ✅ 완료 |
| T037 | [vanilla-extract 전환에 맞춰 문서·주석 정합](T037-ve-docs-alignment.md) | 중간 | ✅ 완료 |
| T038 | [StyleX 전환 타당성 스파이크 (vanilla-extract 대체 검토)](T038-stylex-migration-spike.md) | 중간 | ✅ 완료 |
| T039 | [vanilla-extract → StyleX 전면 전환](T039-stylex-full-migration.md) | 중간 | ✅ 완료 |
| T040 | [사용자별 Task DB·업무 액션·페이지 Store](T040-task-data-lifecycle.md) | 높음 | ✅ 완료 |
| T041 | [UI 접근을 DB·Store·업무 액션으로 통일](T041-ui-db-store-boundary.md) | 높음 | ✅ 완료 |
| T042 | [서버 캐시·클라이언트 Store의 공개 범위와 이름 정리](T042-server-cache-client-store-boundary.md) | 높음 | ✅ 완료 |
| T043 | [현재 인증 사용자 API 명확화](T043-auth-current-user.md) | 중간 | ✅ 완료 |
| T044 | [Provider 범위의 TanStack Store Atom으로 UI 상태 분리](T044-provider-scoped-ui-atoms.md) | 높음 | ✅ 완료 |
| T045 | [TanStack Start 최신 버전 업데이트](T045-tanstack-start-upgrade.md) | 중간 | ✅ 완료 |
| T046 | [TanStack Start 1.0 정식 버전으로 올리기](T046-tanstack-start-1-0.md) | 중간 | ✅ 완료 |
| T048 | [업무 액션 실행 상태를 DB 명령 기반 mutation으로 전환](T048-action-state-via-mutation.md) | 높음 | ✅ 완료 |
| T049 | [첫 로드 이후 실시간 동기화 실패를 화면에 알림](T049-sync-failure-notice.md) | 중간 | ✅ 완료 |
| T050 | [패턴 분석 대시보드 (인사이트 탭)](T050-pattern-insights-dashboard.md) | 높음 | ✅ 완료 |
| T051 | [보안 보완 (10만 사용자 기준)](T051-security-hardening.md) | 높음 | ✅ 완료 |
| T052 | [보안 보완 후속 (T051 후속)](T052-security-followup.md) | 높음 | 🚧 진행중 |
| T053 | [README·docs를 현재 코드와 정합](T053-docs-code-drift.md) | 낮음 | ✅ 완료 |
| T054 | [사용 라이브러리 전부 최신화](T054-deps-upgrade-latest.md) | 중간 | ✅ 완료 |
| T055 | [PGlite 제거, 개발·테스트도 실제 PostgreSQL로](T055-remove-pglite.md) | 중간 | ✅ 완료 |
| T056 | [BFF 정상 종료·준비 상태 확인·유휴 연결 시간](T056-bff-graceful-shutdown-readiness.md) | 높음 | ✅ 완료 |
| T057 | [DB 마이그레이션을 배포 단계 Job으로 분리 + 롤링 호환 규칙](T057-migrations-as-deploy-job.md) | 높음 | ✅ 완료 |
| T058 | [웹의 BFF 주소를 실행 시 설정으로 (공개·내부 주소 분리)](T058-web-runtime-bff-url.md) | 높음 | ✅ 완료 |
| T059 | [주기 정리 작업을 한 Pod에서만 실행](T059-single-runner-background-jobs.md) | 중간 | ✅ 완료 |
| T060 | [SSE 사용자당 연결 제한을 전체 Pod 기준으로](T060-global-sse-connection-limit.md) | 중간 | ✅ 완료 |
| T061 | [DB 연결 예산과 풀 설정](T061-db-connection-budget.md) | 중간 | ✅ 완료 |
| T062 | [컨테이너 이미지·쿠버네티스 매니페스트·Argo CD·ECR CI](T062-k8s-argocd-deploy.md) | 높음 | ✅ 완료 |
| T063 | [리프레시 토큰 회전 원자화와 동시 갱신 유예](T063-atomic-refresh-rotation.md) | 높음 | ✅ 완료 |
| T064 | [액세스 토큰 시계 오차 허용](T064-jwt-clock-skew.md) | 높음 | ✅ 완료 |
| T065 | [Redis 장애 내성과 클라이언트 오판 방지](T065-redis-outage-resilience.md) | 높음 | ✅ 완료 |
| T066 | [생성 요청 멱등성과 가입 경합](T066-idempotent-create-and-signup-race.md) | 중간 | ✅ 완료 |
| T067 | [로그에 Pod 식별자](T067-log-instance-correlation.md) | 낮음 | ✅ 완료 |
| T068 | [로컬 쿠버네티스 분산 환경 (kind + Argo CD)](T068-local-k8s-cluster.md) | 높음 | ✅ 완료 |
| T069 | [AWS 인프라 Terraform (EKS·RDS·ElastiCache·ECR·ALB·Argo CD)](T069-aws-terraform.md) | 높음 | ✅ 완료 |
| T075 | [웹 상태 표시 순서를 공유 계약에서 파생](T075-status-order-derive.md) | 낮음 | ✅ 완료 |
| T076 | [SSE 변경 이벤트 이름을 공유 계약으로](T076-sync-change-event-name.md) | 낮음 | ✅ 완료 |
| T077 | [ws 취약점(GHSA-37g9-w4hg-h9qr)으로 실패하는 Dependency audit 해소](T077-ws-audit-override.md) | 낮음 | ✅ 완료 |
| T078 | [주간 조회 범위의 반환 타입을 공유 계약 TaskRangeRequest로](T078-week-range-contract-type.md) | 낮음 | ✅ 완료 |
| T079 | [web이 bff 내부 모듈을 import 하지 못하게 의존 규칙으로 막기](T079-web-bff-entry-only.md) | 낮음 | ✅ 완료 |
| T080 | [bff 내부 import를 tsconfig 별칭에서 package.json imports로](T080-bff-subpath-imports.md) | 낮음 | ✅ 완료 |
| T081 | [`@tooday/bff` 공개 진입점을 서버 부트 파일에서 타입 전용 파일로 분리](T081-bff-type-contract-entry.md) | 낮음 | ✅ 완료 |
| T082 | [쓰이지 않는 공개 타입 AppType 제거](T082-drop-unused-apptype.md) | 낮음 | ✅ 완료 |
| T083 | [bff 범위 조회 입력을 공유 계약 TaskRangeRequest에서 파생](T083-task-range-input-contract.md) | 낮음 | ✅ 완료 |
| T084 | [T021 문서에 해결된 지점과 남은 범위 기록](T084-t021-progress-record.md) | 낮음 | ✅ 완료 |
| T085 | [프로젝트별 태스크 집계의 project_id 캐스트를 쿼리 선언으로](T085-sql-project-id-narrow-type.md) | 낮음 | ✅ 완료 |
| T086 | [태스크 문서의 빈 `커밋` 머리글 삭제와 인덱스 누락 행 추가](T086-task-docs-header-index-cleanup.md) | 낮음 | ✅ 완료 |
| T087 | [SQL 어댑터 `update()`의 패치→컬럼 매핑을 타입드 맵으로](T087-sql-task-patch-columns.md) | 낮음 | ✅ 완료 |
| T088 | [인사이트 완료율 캐스트를 표본 충분 타입 가드로](T088-insights-sample-type-guard.md) | 낮음 | ✅ 완료 |
| T089 | [memory 어댑터 `update()`의 패치 적용을 타입드 맵으로](T089-memory-task-patch-fields.md) | 낮음 | ✅ 완료 |
| T090 | [Redis 동기화 메시지 검증을 valibot 스키마로](T090-redis-sync-message-schema.md) | 낮음 | ✅ 완료 |
| T091 | [auth Redis 어댑터의 저장 토큰을 스키마로 검증](T091-auth-stored-token-schema.md) | 낮음 | ✅ 완료 |
| T092 | [web 의존 규칙이 npm 패키지를 보게](T092-deps-rule-sees-npm-packages.md) | 낮음 | ✅ 완료 |
| T093 | [재사용·만료 판정 자리에서 회전 스크립트가 세션을 폐기](T093-rotate-script-revokes-session.md) | 낮음 | ✅ 완료 |
| T094 | [tRPC 에러 appCode 타입을 클라이언트까지 추론](T094-trpc-error-shape-inference.md) | 낮음 | ✅ 완료 |
| T095 | [stalled 필터가 표본 충분 가드를 재사용](T095-stalled-filter-sample-guard.md) | 낮음 | ✅ 완료 |
| T096 | [요청 ID 형식 검사를 한 곳에서](T096-request-id-single-rule.md) | 낮음 | ✅ 완료 |
| T097 | [tRPC 에러 판별을 form.ts에서 분리](T097-trpc-error-module.md) | 낮음 | ✅ 완료 |
| T098 | [tRPC 에러 포맷터 테스트가 실제 기본 shape로 검증](T098-error-formatter-test-default-shape.md) | 낮음 | ✅ 완료 |
| T099 | [유니크 위반 판별을 pg의 DatabaseError로](T099-unique-violation-database-error.md) | 낮음 | ✅ 완료 |
| T100 | [폼 기본값을 캐스트 대신 타입 선언으로](T100-form-default-values-typed.md) | 낮음 | ✅ 완료 |
| T101 | [태스크 라우터의 프로젝트 소유 확인을 한 곳으로](T101-task-router-require-project.md) | 낮음 | ✅ 완료 |
| T102 | [업무 액션의 붙잡기·놓기를 한 곳으로](T102-task-commands-while-retained.md) | 낮음 | ✅ 완료 |
| T103 | [auth 라우터의 세션 전부 폐기를 한 곳으로](T103-auth-revoke-all-sessions.md) | 낮음 | ✅ 완료 |
| T104 | [프로덕션 시크릿 강도 검사를 한 곳으로](T104-assert-strong-secret.md) | 낮음 | ✅ 완료 |
| T105 | ['프로젝트 없음' 키를 task-fields 안에 가두기](T105-project-sheet-hides-no-project-key.md) | 낮음 | ✅ 완료 |
| T106 | [메모리 태스크 어댑터의 날짜·시작시각 정렬을 한 곳으로](T106-memory-task-sort-by-date-and-start-at.md) | 낮음 | ✅ 완료 |
| T107 | [이메일 정규화를 한 곳으로](T107-normalize-email.md) | 낮음 | ✅ 완료 |
| T108 | [메모리 어댑터의 마지막 position 조회를 한 곳으로](T108-memory-last-position.md) | 낮음 | ✅ 완료 |
| T109 | [SQL 동기화 리더의 REPEATABLE READ 트랜잭션을 한 곳으로](T109-sql-sync-reader-in-one-snapshot.md) | 낮음 | ✅ 완료 |
| T110 | [SQL 어댑터의 마지막 position 조회를 한 곳으로](T110-sql-last-position.md) | 낮음 | ✅ 완료 |
| T111 | [메모리 어댑터의 '살아 있는 자기 레코드' 조회를 한 곳으로](T111-memory-find-live-record.md) | 낮음 | ✅ 완료 |
| T112 | [SQL tombstone 정리의 삭제·정리 seq 갱신을 한 곳으로](T112-sql-tombstone-remove-victims.md) | 낮음 | ✅ 완료 |
| T113 | [새 세션의 리프레시 토큰 만들기를 한 곳으로](T113-new-session-refresh-token.md) | 낮음 | ✅ 완료 |
| T114 | [회전한 리프레시 토큰 만들기를 한 곳으로](T114-rotated-refresh-token.md) | 낮음 | ✅ 완료 |
| T115 | [빈 env 판정을 nonEmpty 한 곳으로](T115-config-blank-env-non-empty.md) | 낮음 | ✅ 완료 |
| T116 | [리프레시 토큰 만료 판정을 한 곳으로](T116-refresh-token-expired.md) | 낮음 | ✅ 완료 |
| T117 | [로그인·가입 폼의 공통 서버 오류 문구를 한 곳으로](T117-auth-form-error.md) | 낮음 | ✅ 완료 |
| T118 | [SQL 리프레시 토큰의 세션 찾기를 한 곳으로](T118-sql-find-session-id.md) | 낮음 | ✅ 완료 |
| T119 | [폼 제출 오류 표시를 한 곳으로](T119-form-submit-error.md) | 낮음 | ✅ 완료 |
| T120 | [리프레시 세션에서 토큰 쌍 만들기를 한 곳으로](T120-auth-token-pair-for.md) | 낮음 | ✅ 완료 |
| T121 | [새 태스크 화면의 폼 값 구독을 useSelector로](T121-new-task-screen-use-selector.md) | 낮음 | ✅ 완료 |
| T122 | [인사이트 집계의 태스크 묶기를 한 번 훑기로](T122-insights-group-once.md) | 낮음 | ✅ 완료 |
| T123 | [델타의 태스크 변경을 원본에 한 번에 반영](T123-apply-task-delta-in-one-commit.md) | 낮음 | ✅ 완료 |
| T124 | [델타의 프로젝트 변경을 원본에 한 번에 반영](T124-apply-project-delta-in-one-commit.md) | 낮음 | ✅ 완료 |
| T125 | [세션 라이브니스와 cutoff 조회를 함께](T125-verify-live-session-lookups-together.md) | 낮음 | ✅ 완료 |
| T126 | [SSE 접속마다 델타를 한 번만 당기기](T126-pull-delta-once-per-sse-connection.md) | 낮음 | ✅ 완료 |
| T127 | [cutoff 캐시 채우기를 기다리지 않기](T127-cutoff-cache-fill-off-response-path.md) | 낮음 | ✅ 완료 |
| T128 | [델타 동기화 재시도를 지수 백오프와 지터로](T128-pull-retry-backoff-with-jitter.md) | 낮음 | ✅ 완료 |
| T129 | [SSE 재접속 대기를 연결마다 흩뿌리기](T129-sse-reconnect-retry-jitter.md) | 낮음 | ✅ 완료 |
| T130 | [SSE 재접속이 멈추지 않고 지터 백오프로 다시 붙기](T130-sse-reconnect-backoff-without-giving-up.md) | 낮음 | ✅ 완료 |
| T131 | [만료 리프레시 토큰을 배치로 나눠 청소](T131-sweep-expired-refresh-tokens-in-batches.md) | 낮음 | ✅ 완료 |
| T132 | [주기 청소가 부팅을 막지 않고 겹치지 않게](T132-periodic-sweeps-never-block-boot.md) | 낮음 | ✅ 완료 |
| T133 | [인사이트 기간 나누기를 한 곳으로](T133-split-insight-windows-in-one-place.md) | 낮음 | ✅ 완료 |
| T134 | [이미 받은 변경만 담은 델타로 서버 집계를 다시 부르지 않기](T134-skip-aggregate-refetch-for-known-delta.md) | 낮음 | ✅ 완료 |
| T135 | [응답 시간 상한 만들기를 한 곳으로](T135-build-response-timeouts-in-one-place.md) | 낮음 | ✅ 완료 |
| T136 | [SSE 연결 수명을 연결마다 흩뿌려 함께 닫히지 않게](T136-spread-sse-lifetime-per-connection.md) | 낮음 | ✅ 완료 |
| T137 | [인사이트는 무효화될 때만 다시 불러오기](T137-refetch-insights-only-when-invalidated.md) | 낮음 | ✅ 완료 |
| T138 | [프로젝트 집계는 커서 뒤에 읽고 무효화될 때만 다시 불러오기](T138-read-summaries-after-cursor-and-refetch-on-invalidate.md) | 낮음 | ✅ 완료 |
| T139 | [Redis 재구독 뒤 따라잡기 신호를 흩뿌리기](T139-spread-resubscribe-catch-up-signals.md) | 낮음 | ✅ 완료 |
| T140 | [태스크 델타를 limit만큼 끊어 받기](T140-page-task-changes-by-limit.md) | 낮음 | ✅ 완료 |
| T141 | [태스크 표시 순서를 조회 한 곳에서](T141-order-task-views-in-the-query.md) | 낮음 | ✅ 완료 |
| T142 | [웹이 태스크 델타를 페이지로 끝까지 이어받기](T142-resume-task-changes-page-by-page.md) | 낮음 | ✅ 완료 |
| T143 | [밀린 일 목록과 전체 개수를 쿼리 하나로](T143-read-overdue-list-and-count-in-one-query.md) | 낮음 | ✅ 완료 |
| T144 | [대상이 없는 태스크 쓰기는 sync seq를 쓰지 않게](T144-failed-task-writes-leave-no-sync-seq.md) | 낮음 | ✅ 완료 |
| T145 | [오늘 화면의 구간 나누기를 한 번에](T145-group-today-tasks-by-section-in-one-pass.md) | 낮음 | ✅ 완료 |
| T146 | [읽지 않는 tasks.completed_at 쓰기 제거 (컬럼 삭제 1단계)](T146-stop-writing-task-completed-at.md) | 낮음 | ✅ 완료 |
| T147 | [T001~T009의 커밋 머리글을 main 해시로](T147-point-early-task-commit-headers-to-main.md) | 낮음 | ✅ 완료 |
| T148 | [tasks.completed_at 컬럼 삭제 (컬럼 삭제 2단계)](T148-drop-task-completed-at-column.md) | 낮음 | ✅ 완료 |
| T149 | [생성 재시도는 sync seq를 쓰지 않게](T149-issue-no-sync-seq-for-create-retries.md) | 낮음 | ✅ 완료 |
| T150 | [DB 스키마 전체를 DatabaseSchema 타입과 맞추는 테스트](T150-check-every-table-against-database-schema.md) | 낮음 | ✅ 완료 |
| T151 | [마이그레이션 연결의 잠금 대기에 상한](T151-cap-migration-lock-waits.md) | 낮음 | ✅ 완료 |
| T152 | [Redis Lua 스크립트를 EVALSHA로 실행](T152-run-redis-scripts-by-sha.md) | 낮음 | ✅ 완료 |
| T153 | [공유 설계 문서의 코드 위치를 지금 코드와 맞춤](T153-point-task-sharing-design-at-current-sync-code.md) | 낮음 | ✅ 완료 |
| T154 | [시한 테스트가 시한이 빠지면 멈추지 않고 제때 실패하게](T154-fail-deadline-tests-on-time.md) | 낮음 | ✅ 완료 |
| T155 | [규칙·동작과 어긋난 주석·문서 문장을 맞춤](T155-align-comments-and-docs-with-current-rules.md) | 낮음 | ✅ 완료 |
| T156 | [SSE 동시 연결 상한 초과를 재접속 대기만 담은 스트림으로 답함](T156-answer-sse-limit-with-retry-only-stream.md) | 중간 | ✅ 완료 |
| T157 | [마이그레이션이 만든 인덱스·제약을 정의까지 테스트로 고정](T157-pin-migrated-indexes-and-constraints.md) | 낮음 | ✅ 완료 |
| T158 | [프로젝트 생성 응답에 그 행의 sync seq를 싣는다](T158-return-created-project-sync-seq.md) | 중간 | ✅ 완료 |
| T159 | [SSE 상한 초과 경로의 연결 수 반환과 보안 로그 scope를 테스트로 고정](T159-pin-sse-over-limit-lease-return-and-log-scope.md) | 낮음 | ✅ 완료 |
| T160 | [웹이 프로젝트 생성 응답의 seq로 자기 생성을 알아본다](T160-recognize-own-project-creation-by-sync-seq.md) | 중간 | ✅ 완료 |
| T161 | [app.test의 응답 검사가 스키마에 없는 키를 지우지 않고 잡게 한다](T161-fail-app-tests-on-response-keys-outside-schema.md) | 낮음 | ✅ 완료 |
| T162 | [프로덕션 인증에서 접두사 없는 옛 이름 쿠키 경로를 지운다](T162-drop-unprefixed-legacy-auth-cookie-path.md) | 높음 | ✅ 완료 |
| T163 | [BFF 런타임과 CI의 Bun을 보안 수정이 들어간 1.4.5로 올린다](T163-upgrade-bun-to-1-4-5.md) | 높음 | ✅ 완료 |
| T164 | [Bun 버전을 package.json 한 곳에 두고 Dependabot이 Bun 베이스 이미지를 감시하게 한다](T164-declare-bun-version-once-and-watch-bun-image.md) | 중간 | ✅ 완료 |
| T165 | [동기화 재시도 테스트가 무작위 재시도 지연 때문에 드물게 실패하지 않게 한다](T165-pin-jitter-and-drive-time-in-sync-retry-test.md) | 중간 | ✅ 완료 |
| T166 | [공개된 지 3일이 안 된 npm 버전을 설치하지 않게 한다](T166-hold-back-npm-versions-younger-than-3-days.md) | 중간 | ✅ 완료 |
| T167 | [웹 런타임 Node 이미지를 정확한 버전으로 적어 Dependabot이 감시하게 한다](T167-pin-web-node-image-for-dependabot.md) | 중간 | ✅ 완료 |
| T168 | [사용자 전체 폐기가 진행 중인 회전의 새 토큰을 놓치지 않게 한다](T168-revoke-every-session-under-its-lock.md) | 높음 | ✅ 완료 |
| T169 | [베이스 이미지를 태그와 다이제스트로 고정한다](T169-pin-base-images-by-tag-and-digest.md) | 중간 | ✅ 완료 |
| T170 | [의존성 감사를 머지 기준(high)과 주간 감시 기준(moderate)으로 나눈다](T170-split-audit-gate-high-and-watch-moderate.md) | 중간 | ✅ 완료 |
| T171 | [회전과 세션 폐기가 겹치는 경우를 순서를 정해 테스트한다](T171-drive-rotate-revoke-interleavings-deterministically.md) | 중간 | ✅ 완료 |
| T172 | [열린 SSE가 핑마다 세션을 다시 확인해, 폐기된 세션의 스트림을 닫는다](T172-recheck-session-at-every-sse-ping.md) | 중간 | ✅ 완료 |
| T173 | [Redis 세션 폐기를 회전과 같은 Lua 함수로, 스크립트 한 번에 한다](T173-revoke-redis-session-in-one-script.md) | 낮음 | ✅ 완료 |
| T174 | [운영자의 사용자 세션 폐기를 앱과 같은 코드로 한다](T174-revoke-user-sessions-from-operator-command.md) | 높음 | ✅ 완료 |
| T175 | [tasks (user_id, position) 인덱스를 잠금 없이 추가한다: 마이그레이션마다 트랜잭션을 고른다](T175-add-tasks-position-index-concurrently.md) | 중간 | ✅ 완료 |
| T176 | [모든 사용자의 세션 폐기를 운영자 명령 하나로 한다](T176-revoke-all-users-sessions-from-operator-command.md) | 높음 | ✅ 완료 |
| T177 | [마이그레이션 실행기가 죽으면 서버가 그 세션을 끝내 잠금을 푼다](T177-detect-dead-migration-runner-on-server.md) | 중간 | ✅ 완료 |
| T178 | [사라진 클라이언트를 서버가 약 60초 뒤 끊어 잠금을 푼다](T178-detect-vanished-db-clients-on-server.md) | 중간 | ✅ 완료 |
| T179 | [앱이 연 Redis 연결은 종료 때 연 쪽이 닫는다](T179-close-app-redis-connections-on-shutdown.md) | 낮음 | ✅ 완료 |
| T180 | [DB 서버가 연결을 끊어도 BFF 프로세스가 살아 있게 한다](T180-keep-bff-alive-when-db-drops-connections.md) | 높음 | ✅ 완료 |
| T181 | [종료 절차를 함수로 옮겨 순서·실패 격리·중복 신호를 테스트로 고정한다](T181-extract-shutdown-procedure-with-tests.md) | 낮음 | ✅ 완료 |
| T182 | [응답하지 않거나 세션이 끝난 DB 연결을 풀에 돌려보내지 않는다](T182-discard-unresponsive-or-ended-db-connections.md) | 높음 | ✅ 완료 |
| T183 | [Redis 구독 연결이 응답하지 않으면 PING으로 알아차리고 다시 붙는다](T183-detect-dead-redis-subscriber-with-ping.md) | 중간 | ✅ 완료 |
| T184 | [Redis 명령 연결이 응답하지 않으면 PING으로 알아차리고 다시 붙는다](T184-detect-unresponsive-redis-command-connection-with-ping.md) | 중간 | ✅ 완료 |
| T185 | [DB 서버가 사라지면 BFF 쪽 연결도 keepalive로 알아차린다](T185-enable-client-keepalive-on-postgres-connections.md) | 중간 | ✅ 완료 |
| T186 | [동기화 브로커 경고 로그를 이름마다 따로 1분 1회로 남긴다](T186-throttle-sync-broker-warnings-per-event-name.md) | 낮음 | ✅ 완료 |
| T187 | [로컬 redis-server 부산물이 커밋되지 않게 무시 목록에 넣는다](T187-ignore-local-redis-persistence-files.md) | 낮음 | ✅ 완료 |
| T188 | [손으로 만든 1분 1회 경고 나머지 세 곳을 공용 도구로 옮긴다](T188-migrate-remaining-throttled-warnings-to-shared-tool.md) | 낮음 | ✅ 완료 |
| T189 | [동기화 구독 연결도 명령 연결과 같은 점검 장치를 쓴다](T189-unify-sync-subscriber-heartbeat.md) | 낮음 | ✅ 완료 |
| T190 | [Redis 연결은 PING에 답할 때만 회복으로 기록한다](T190-mark-redis-recovered-only-after-ping-answer.md) | 중간 | ✅ 완료 |
| T191 | [로그용 오류 메시지 변환을 한 곳으로 모은다](T191-unify-error-message-for-logs.md) | 낮음 | ✅ 완료 |
| T192 | [PING 상한은 그 PING을 보낸 연결에만 작용한다](T192-close-only-the-connection-that-missed-ping.md) | 중간 | ✅ 완료 |
| T193 | [로그용 오류 메시지 변환이 어떤 값에도 문자열을 돌려준다](T193-make-error-message-total.md) | 중간 | ✅ 완료 |
| T194 | [처리되지 않은 오류는 구조화된 한 줄을 남기고 끝낸다](T194-log-fatal-errors-as-one-line.md) | 중간 | ✅ 완료 |
| T195 | [로그 필드 값을 JSON으로 직렬화되는 타입으로 계약한다](T195-type-log-fields-as-json-values.md) | 낮음 | ✅ 완료 |
| T196 | [ALB가 RFC 7230을 지키는 요청만 Pod에 넘긴다](T196-alb-blocks-non-rfc7230-requests.md) | 높음 | ✅ 완료 |
| T197 | [기동 설정 오류도 process_fatal_error 한 줄로 끝낸다](T197-log-config-errors-as-fatal-line.md) | 중간 | ✅ 완료 |
| T198 | [DB·Redis 주소는 한 번 읽은 값으로 검사하고 쓴다](T198-read-db-and-redis-urls-once.md) | 높음 | ✅ 완료 |
| T199 | [막힌 요청의 이유를 볼 수 있게 ALB 액세스 로그를 S3에 남긴다](T199-alb-access-logs-to-s3.md) | 중간 | ✅ 완료 |
| T200 | [세 시크릿을 한 규칙으로 읽고, 앞뒤 공백은 떼지 않고 거부한다](T200-reject-padded-secrets.md) | 높음 | ✅ 완료 |
| T201 | [Terraform 정적 검사(fmt·init·validate)를 CI에서 돌린다](T201-terraform-static-checks-in-ci.md) | 중간 | ✅ 완료 |
| T202 | [NODE_ENV를 한 곳에서 정확한 값으로 읽고, 규칙 밖 값이면 기동하지 않는다](T202-exact-node-env.md) | 높음 | ✅ 완료 |
| T203 | [JWT 서명 키 회전 절차를 3단계 하나로 통일하고 단계별 설정 쌍을 테스트로 고정한다](T203-jwt-rotation-three-steps.md) | 중간 | ✅ 완료 |
| T204 | [외부 Terraform 모듈을 정확한 버전으로 고정하고, 고정 규칙을 CI(tflint)가 지키게 한다](T204-pin-terraform-modules.md) | 중간 | ✅ 완료 |
| T205 | [BFF_LOG_FORMAT을 한 곳에서 정확한 값으로 읽고, 규칙 밖 값이면 기동하지 않는다](T205-exact-log-format.md) | 높음 | ✅ 완료 |
| T206 | [모든 모듈 호출(중첩 포함)의 출처를 허용 목록으로 검사한다](T206-module-source-allowlist.md) | 중간 | ✅ 완료 |
| T207 | [ALB 액세스 로그를 보관 기간 안에는 지우거나 덮어쓸 수 없게 한다(버킷 정책 거부)](T207-alb-access-logs-deny-delete-overwrite.md) | 중간 | ✅ 완료 |
| T208 | [ALB 액세스 로그 버킷 정책과 수명 규칙의 의미를 terraform test로 고정한다](T208-alb-access-logs-terraform-test.md) | 중간 | ✅ 완료 |
| T209 | [BFF Pod 종료 시간 예산을 렌더한 production 매니페스트로 검사한다](T209-bff-shutdown-budget-check.md) | 중간 | ✅ 완료 |
| T210 | [Terraform 하한 버전을 1.14로 올린다(테스트 정리 단계가 data source를 다시 읽지 않는 첫 줄)](T210-terraform-floor-1-14.md) | 중간 | ✅ 완료 |
| T211 | [ALB 요청 검증 검사를 렌더한 production 매니페스트로 돌린다](T211-alb-check-rendered-manifest.md) | 중간 | ✅ 완료 |
| T212 | [Argo CD Application이 CI와 같은 렌더를 요청하는지 CI로 검사한다](T212-argocd-render-source-check.md) | 중간 | ✅ 완료 |
| T213 | [CI Terraform 버전이 required_version 하한과 같은 줄인지 검사한다](T213-terraform-ci-version-floor-line.md) | 중간 | ✅ 완료 |
| T214 | [Argo CD Application의 동기화 설정이 Git 렌더 값을 적용에서 빼지 않는지 CI로 검사한다](T214-argocd-sync-policy-check.md) | 중간 | ✅ 완료 |
| T215 | [Terraform 루트 모듈을 표준 모듈 구조에 맞추고 tflint 번들 규칙 전체로 지킨다](T215-terraform-standard-module-structure.md) | 중간 | ✅ 완료 |
| T216 | [렌더한 리소스의 Argo CD·Helm 주석을 허용 목록으로 CI에서 검사한다](T216-argocd-resource-annotations-check.md) | 중간 | ✅ 완료 |
| T217 | [중첩 모듈 호출이 루트 모듈의 main.tf에만 있는지 CI로 검사한다](T217-terraform-module-call-file-check.md) | 중간 | ✅ 완료 |
| T218 | [렌더한 리소스의 Argo CD 동기화 순서(설정·비밀 → 마이그레이션 Sync 훅 Job → 앱)를 CI에서 검사한다](T218-argocd-sync-order-check.md) | 중간 | ✅ 완료 |
| T219 | [PR 검사 워크플로가 실패를 숨기는 키를 갖지 않는지 허용 목록으로 CI에서 검사한다](T219-pr-workflow-fail-hiding-keys-check.md) | 중간 | ✅ 완료 |
| T220 | [렌더한 워크로드가 참조하는 ConfigMap·Secret이 렌더에 있는지 CI에서 검사한다](T220-workload-config-references-check.md) | 중간 | ✅ 완료 |
| T221 | [PR 검사 워크플로의 run 단계 기본 셸을 bash(-eo pipefail)로 고정하고 CI에서 지킨다](T221-pr-workflow-default-shell-bash.md) | 중간 | ✅ 완료 |
| T222 | [모든 Helm 릴리스가 정확한 차트 버전으로 설치되게 하고 CI에서 지킨다](T222-helm-release-exact-chart-versions.md) | 중간 | ✅ 완료 |
| T223 | [렌더한 파드 템플릿의 키가 클러스터 쿠버네티스 버전(1.33)의 스키마 안에 있는지 CI에서 검사한다](T223-pod-template-keys-kubernetes-schema.md) | 중간 | ✅ 완료 |
| T224 | [Argo CD를 지원 중이고 클러스터 버전(1.33)에서 시험된 3.5로 올린다](T224-argocd-3-5-upgrade.md) | 중간 | ✅ 완료 |
| T225 | [EKS 클러스터 쿠버네티스 버전의 지원 기간을 고정한 AWS 문서 원문으로 CI가 지킨다](T225-eks-version-support-check.md) | 중간 | ✅ 완료 |
| T226 | [EKS 클러스터 쿠버네티스 버전을 지원 중이고 Argo CD 3.5가 시험한 1.36으로 올린다](T226-kubernetes-1-36-upgrade.md) | 중간 | ✅ 완료 |
| T227 | [설치한 Argo CD 마이너의 지원 기간을 고정한 일정표 원문으로 CI가 지킨다](T227-argocd-support-window-check.md) | 중간 | ✅ 완료 |
| T228 | [Argo CD를 클러스터 버전(1.36)에서 시험된 가장 새 마이너 3.6으로 올린다](T228-argocd-3-6-upgrade.md) | 중간 | ✅ 완료 |
| T229 | [metrics-server를 의존성 CVE 수정이 든 0.9.2로 올린다](T229-metrics-server-0-9-upgrade.md) | 중간 | ✅ 완료 |
| T230 | [EKS 클러스터 쿠버네티스 버전을 클러스터 구성요소 문서가 모두 허용하는 1.37로 올린다](T230-kubernetes-1-37-upgrade.md) | 중간 | ✅ 완료 |
| T231 | [설치하는 Argo CD 태그의 원문이 적은 kustomize·쿠버네티스 버전과 저장소 값이 맞는지 CI가 지킨다](T231-argocd-release-components-check.md) | 중간 | ✅ 완료 |
| T232 | [고정한 원문은 sha256을 비교한 뒤에만 저장된다는 것을 받기 스크립트 넷 모두에서 CI가 지킨다](T232-save-pinned-sources.md) | 중간 | ✅ 완료 |
| T233 | [로컬 클러스터를 운영 설정이 가리키는 쿠버네티스 마이너와 metrics-server·Argo CD 버전으로 띄운다](T233-local-cluster-production-versions.md) | 중간 | ✅ 완료 |
| T234 | [`bun run typecheck`가 scripts 아래의 TypeScript도 BFF와 같은 규칙으로 검사한다](T234-scripts-typecheck.md) | 중간 | ✅ 완료 |
| T235 | [Argo CD·metrics-server 차트의 appVersion과 덮은 이미지 태그가 맞는지 CI가 지킨다](T235-helm-chart-app-version-check.md) | 중간 | ✅ 완료 |
| T236 | [PR마다 도는 검사 단계가 빠지거나 다르게 바뀌면 CI가 실패한다](T236-pr-check-steps.md) | 중간 | ✅ 완료 |
| T237 | [Argo CD·metrics-server 이미지를 다이제스트로 고정하고 태그와 같은 이미지인지 CI가 지킨다](T237-image-digest-pinning.md) | 중간 | ✅ 완료 |
| T238 | [비밀번호 교체와 세션 무효화 시각을 한 UPDATE 문으로 쓴다](T238-atomic-password-replacement.md) | 높음 | ✅ 완료 |
| T239 | [앱 컨테이너 로그를 CloudWatch Logs에 모은다](T239-container-logs-to-cloudwatch.md) | 높음 | ✅ 완료 |
| T240 | [웹이 던지는 오류에 BFF 응답과 검증한 값을 싣지 않는다](T240-web-errors-without-response.md) | 높음 | ✅ 완료 |
| T241 | [확인한 비밀번호가 지금도 유효할 때만 결과를 내준다](T241-current-password-only.md) | 높음 | ✅ 완료 |
| T242 | [비밀값 검사가 모든 push를 그 커밋까지의 이력만으로 검사한다](T242-secret-scan-range.md) | 높음 | ✅ 완료 |
| T243 | [화면을 준비하다 난 500의 이유를 웹 로그에 한 줄로 남긴다](T243-web-route-failure-log.md) | 중간 | ✅ 완료 |
| T244 | [PR마다 운영 이미지를 만들어 켜 본다](T244-production-image-check.md) | 높음 | ✅ 완료 |
| T245 | [요청에 실리는 id의 계약을 UUID 하나로 모은다](T245-uuid-id-contract.md) | 중간 | ✅ 완료 |
| T246 | [계정을 바꾸는 쓰기와 감사 기록을 한 트랜잭션에 넣는다](T246-account-audit-events.md) | 높음 | ✅ 완료 |
| T247 | [저장하거나 찾는 글자 칸은 U+0000을 받지 않는 계약 하나로 시작한다](T247-storable-text-contract.md) | 중간 | ✅ 완료 |
| T248 | [1년이 지난 감사 기록을 DB 함수가 지운다](T248-audit-event-retention.md) | 높음 | ✅ 완료 |
| T249 | [앱에 필요한 DB 권한을 역할 하나로 정하고 BFF 테스트를 그 권한으로 돌린다](T249-app-database-role.md) | 높음 | ✅ 완료 |
| T250 | [세션 폐기 명령은 저장된 사용자 id로 세션을 끊는다](T250-revoke-by-stored-user-id.md) | 높음 | ✅ 완료 |
| T251 | [비밀값 검사가 이력에 더해진 모든 줄을 본다](T251-secret-scan-every-added-line.md) | 높음 | ✅ 완료 |
| T252 | [비밀값 검사가 커밋과 태그 객체도 본다](T252-secret-scan-commit-objects.md) | 높음 | ✅ 완료 |
| T253 | [앱과 마이그레이션의 DB 계정을 나눈다](T253-separate-app-database-login.md) | 높음 | ✅ 완료 |
| T254 | [없는 이메일의 로그인도 같은 검증을 거친다는 저장소 계약](T254-unknown-email-login-contract.md) | 높음 | ✅ 완료 |
| T255 | [External Secrets의 AWS 권한을 두 비밀 읽기로 좁힌다](T255-external-secrets-read-policy.md) | 높음 | ✅ 완료 |
| T256 | [앱의 비밀을 Terraform 상태에 남기지 않는다](T256-app-secrets-out-of-terraform-state.md) | 높음 | ✅ 완료 |
| T257 | [소유자 계정이 필요한 운영 일을 정해 둔 명령으로 한다](T257-owner-account-commands.md) | 높음 | ✅ 완료 |
| T258 | [소유자의 DB 비밀번호를 Terraform 상태에 남기지 않는다](T258-owner-password-out-of-terraform-state.md) | 높음 | ✅ 완료 |
| T259 | [감사 기록 정리가 사흘 동안 끝나지 않으면 메일로 알린다](T259-audit-retention-alarm.md) | 높음 | ✅ 완료 |
| T260 | [웹의 BFF 요청은 30초 안에 끝난다](T260-web-bff-request-deadline.md) | 높음 | ✅ 완료 |
| T261 | [웹 태스크 캐시의 행 저장을 한 모듈로 뗀다](T261-web-synced-rows.md) | 중간 | ✅ 완료 |
| T262 | [마이그레이션 테스트의 임시 DB는 그 테스트가 끝날 때 지운다](T262-scratch-database-lifetime.md) | 높음 | ✅ 완료 |
| T263 | [Redis가 인증을 거절하면 BFF가 뜨지 않는다](T263-redis-credentials-at-boot.md) | 높음 | ✅ 완료 |
| T264 | [웹 태스크 캐시의 변경 받아 오기를 한 모듈로 뗀다](T264-web-task-change-feed.md) | 중간 | ✅ 완료 |
| T265 | [앱 DB 계정마다 연결 한도를 건다](T265-app-login-connection-limit.md) | 높음 | ✅ 완료 |
| T266 | [세션 무효화 시각을 읽지 못해도 갱신 토큰을 잃지 않는다](T266-read-cutoff-before-rotating.md) | 높음 | ✅ 완료 |
| T267 | [답을 잃은 갱신을 다시 보내면 세션이 이어진다](T267-refresh-key.md) | 높음 | ✅ 완료 |
| T268 | [CI가 바깥 파일을 받다 난 순간 장애로 실패하지 않는다](T268-ci-download-retry.md) | 높음 | ✅ 완료 |
| T269 | [비밀번호 규칙을 한 곳에 두고, 설정의 비밀번호 폼도 그 규칙을 쓴다](T269-one-password-rule.md) | 중간 | ✅ 완료 |
| T270 | [BFF의 SSE 처리를 `app.ts`에서 떼고, 연결의 두 자리를 한 번에 잡고 놓는다](T270-sync-events-module.md) | 중간 | ✅ 완료 |
| T271 | [Redis 구독 테스트는 약속하지 않은 로그 순서를 요구하지 않는다](T271-redis-recovery-log-order.md) | 높음 | ✅ 완료 |
| T272 | [뒤늦게 걸린 첫 Redis 구독도 놓친 변경을 따라잡게 한다](T272-late-first-subscription.md) | 높음 | ✅ 완료 |
| T273 | [오프라인에서 누른 쓰기가 멈추지 않고 실패로 끝난다](T273-offline-commands.md) | 높음 | ✅ 완료 |
| T274 | [웹 태스크 캐시에서 "받아 둔 범위"의 관리를 한 모듈로 뗀다](T274-held-scopes.md) | 중간 | ✅ 완료 |
| T275 | [BFF가 환경 변수를 읽는 규칙을 한 곳에 두고, 숫자 설정은 정수만 받는다](T275-env-readers.md) | 중간 | ✅ 완료 |
| T276 | [지워진 행을 만들었던 생성 요청이 다시 오면, 산 것처럼 돌려주지 않는다](T276-create-replay.md) | 높음 | ✅ 완료 |
| T277 | [답을 잃은 생성을 다시 눌러도 하나만 남는다](T277-submit-once.md) | 높음 | ✅ 완료 |
| T278 | [BFF 정리 작업 셋의 배치 반복을 하나로 모으고, 셋 모두 다 지웠는지 남긴다](T278-delete-in-batches.md) | 중간 | ✅ 완료 |
| T279 | [BFF 설정을 주제마다 한 파일에 둔다](T279-config-by-topic.md) | 중간 | ✅ 완료 |
| T280 | [답을 잃은 가입을 다시 눌러도 그 계정으로 들어간다](T280-resume-signup.md) | 높음 | ✅ 완료 |
| T281 | [두 사용자가 같은 id를 동시에 만들면 늦은 쪽도 404를 받는다](T281-same-id-race.md) | 중간 | ✅ 완료 |
| T282 | [정리 작업의 실행기를 빠뜨리면 타입 검사가 막는다](T282-required-job-runner.md) | 중간 | ✅ 완료 |
| T283 | [BFF 테스트의 설정을 한 곳에서 만든다](T283-test-config.md) | 중간 | ✅ 완료 |
| T284 | [한 사용자의 쓰기가 몰려도 다른 사용자가 연결을 얻는다](T284-user-write-turns.md) | 높음 | ✅ 완료 |
| T285 | [집계를 다시 읽다 실패해도 화면의 숫자가 스스로 맞춰진다](T285-aggregate-retry.md) | 중간 | ✅ 완료 |
| T286 | [인사이트의 진단 규칙을 규칙마다 함수 하나로 나눈다](T286-diagnosis-rules.md) | 중간 | ✅ 완료 |
| T287 | [BFF 테스트의 앱을 한 곳에서 조립한다](T287-test-app.md) | 중간 | ✅ 완료 |
| T288 | [정리 작업을 잠금을 쥔 연결에서 돌린다](T288-job-on-lock-connection.md) | 높음 | ✅ 완료 |
| T289 | [한 사용자의 조회가 몰려도 다른 사용자가 바로 읽는다](T289-user-read-turns.md) | 높음 | ✅ 완료 |
| T290 | [웹 집계를 언제 다시 읽을지를 한 모듈이 정한다](T290-task-aggregates-module.md) | 중간 | ✅ 완료 |
| T291 | [DB·Redis와 바깥으로 나가는 길을 좁힌다](T291-narrow-egress.md) | 높음 | ✅ 완료 |
| T292 | [화면을 새로 열어도 로그인이 유지된다](T292-keep-signed-in-on-reload.md) | 높음 | ✅ 완료 |
| T293 | [세션을 확인하지 못한 것을 "로그인 안 됨"으로 답하지 않는다](T293-unverifiable-session-503.md) | 높음 | ✅ 완료 |
| T294 | [`createApp`에 빠뜨린 의존성은 타입 검사가 막는다](T294-required-app-deps.md) | 중간 | ✅ 완료 |
| T295 | [BFF 테스트가 로그를 적는 로거를 하나로 모은다](T295-one-recording-logger.md) | 중간 | ✅ 완료 |
| T296 | [다른 계정의 것이라고 밝힌 요청을 거절한다](T296-reject-other-account.md) | 높음 | ✅ 완료 |
| T297 | [열린 탭은 자기 계정을 밝히고, 거절되면 새로 연다](T297-state-the-account.md) | 높음 | ✅ 완료 |
| T298 | [집계는 한 번에 하나만 읽고, 그사이 바뀐 것은 모아 다시 읽는다](T298-one-aggregate-read-at-a-time.md) | 높음 | ✅ 완료 |
| T299 | [조립할 때 빠뜨린 설정은 타입 검사가 막는다](T299-required-composition-args.md) | 중간 | ✅ 완료 |
| T300 | [처음 읽기가 실패한 화면은 다시 열 때 새로 읽는다](T300-reopen-after-failed-first-read.md) | 높음 | ✅ 완료 |
| T301 | [서버가 그려 보낸 프로젝트 집계는 한 번만 쓴다](T301-ssr-summary-does-not-return.md) | 중간 | ✅ 완료 |
| T302 | [기다리다 끊긴 조회는 차례 줄에서 바로 뺀다](T302-drop-abandoned-reads.md) | 중간 | ✅ 완료 |
| T303 | [인사이트 진단의 값은 종류마다 이름과 타입이 정해진다](T303-insight-params-per-kind.md) | 중간 | ✅ 완료 |
| T304 | [로그인 화면 테스트가 열어 둔 앞 화면과 다투지 않는다](T304-tests-do-not-race-the-open-screen.md) | 높음 | ✅ 완료 |
| T305 | [지워진 업무와 옛 값이 화면에 남지 않는다](T305-only-what-the-server-has.md) | 높음 | ✅ 완료 |
| T306 | [읽기는 서로 기다리지 않는다](T306-reads-do-not-wait-in-line.md) | 높음 | ✅ 완료 |
| T307 | [세션은 필요한 요청에서만 확인한다](T307-session-check-where-needed.md) | 높음 | ✅ 완료 |
| T308 | [공통 계약의 task.ts를 주제마다 나눈다](T308-shared-contract-files.md) | 중간 | ✅ 완료 |
| T309 | [쿠키를 바꾸는 요청은 탭 사이에 하나씩 보낸다](T309-one-cookie-change-at-a-time.md) | 높음 | ✅ 완료 |
| T310 | [첫 화면은 프로젝트를 따로 묻지 않는다](T310-first-screen-asks-once.md) | 높음 | ✅ 완료 |
| T311 | [저장소가 잠깐 멈춰도 토큰 갱신이 이어진다](T311-refresh-survives-short-stalls.md) | 높음 | ✅ 완료 |
| T312 | [업무의 SQL 저장소를 하는 일마다 나눈다](T312-sql-stores-by-topic.md) | 중간 | ✅ 완료 |
| T313 | [답이 오지 않는 저장이 다른 것을 막지 않는다](T313-stalled-save-holds-nothing-else.md) | 높음 | ✅ 완료 |
| T314 | [로그인은 한 번에 저장하고, 끝난 세션은 목록에서 빠진다](T314-login-in-one-step.md) | 높음 | ✅ 완료 |
| T315 | [업무를 지우면 오늘로 돌아간다](T315-back-to-today-after-delete.md) | 높음 | ✅ 완료 |
| T316 | [업무 캐시에서 서버와 맞추는 일을 나눈다](T316-keep-sync-out-of-task-cache.md) | 중간 | ✅ 완료 |
| T317 | [업무 삭제를 다시 보내도 성공한다](T317-delete-can-be-sent-again.md) | 높음 | ✅ 완료 |
| T318 | [실패한 화면은 다시 열 때만 새로 읽는다](T318-ask-once-for-failed-screen.md) | 높음 | ✅ 완료 |
| T319 | [세션은 마지막 토큰과 함께 끝나고 지난 토큰을 붙잡지 않는다](T319-session-ends-with-last-token.md) | 중간 | ✅ 완료 |
| T320 | [동기화 브로커를 하는 일에 따라 나눈다](T320-split-sync-broker.md) | 중간 | ✅ 완료 |
| T321 | [로그아웃하면 어느 화면에 있든 로그인 화면으로 간다](T321-leave-for-login-after-sign-out.md) | 높음 | ✅ 완료 |
| T322 | [새 업무를 만들고 떠난 사람을 오늘로 끌고 가지 않는다](T322-stay-where-the-user-went.md) | 높음 | ✅ 완료 |
| T323 | [숫자 설정은 값이 닿는 곳이 받는 만큼만 받는다](T323-number-settings-have-upper-bounds.md) | 높음 | ✅ 완료 |
| T324 | [업무 저장소 포트에는 제품이 부르는 것만 둔다](T324-task-store-port-only-what-is-called.md) | 중간 | ✅ 완료 |
| T325 | [문서를 브라우저에 저장하지 않아 뒤로 가기가 앞 사용자의 화면을 되살리지 않는다](T325-do-not-store-documents.md) | 높음 | ✅ 완료 |
| T326 | [데이터와 커서를 한 스냅샷에서 읽는 것을 테스트로 지킨다](T326-guard-one-snapshot-reads.md) | 높음 | ✅ 완료 |
| T327 | [갱신이 겹쳤을 때 진 탭이 이긴 탭까지 로그아웃시키지 않는다](T327-keep-session-when-refreshes-overlap.md) | 높음 | ✅ 완료 |
| T328 | [메모리 업무 저장소를 SQL 쪽과 같은 모양으로 나눈다](T328-memory-stores-like-sql.md) | 중간 | ✅ 완료 |
| T329 | [리프레시 토큰이 자기 세션을 증명하게 한다](T329-refresh-token-proves-its-session.md) | 높음 | ✅ 완료 |
| T330 | [브라우저가 되살린 문서는 가린 채 다시 읽는다](T330-reread-restored-documents.md) | 높음 | ✅ 완료 |
| T331 | [레이트 리밋의 남은 시간은 지금의 창을 넘지 않는다](T331-rate-limit-within-current-window.md) | 중간 | ✅ 완료 |
| T332 | [구독 유지의 테스트를 그 코드 옆으로 옮긴다](T332-subscription-tests-beside-subscription.md) | 중간 | ✅ 완료 |
| T333 | [한 번 들은 버전보다 옛 답은 업무를 되살리지 않는다](T333-older-answers-do-not-revive.md) | 높음 | ✅ 완료 |
| T334 | [세션을 확인하지 못한 SSE는 갱신을 부르지 않고 잠시 뒤 다시 붙는다](T334-sse-reconnects-when-unverifiable.md) | 중간 | ✅ 완료 |
| T335 | [준비 점검은 요청과 다른 연결로 DB를 본다](T335-readiness-own-connection.md) | 높음 | ✅ 완료 |
| T336 | [업무 캐시의 테스트를 제품 코드가 나뉜 모양대로 나눈다](T336-split-task-cache-tests.md) | 중간 | ✅ 완료 |
| T337 | [업무는 자기 사람의 프로젝트만 가리킨다](T337-tasks-point-at-own-projects.md) | 중간 | ✅ 완료 |
| T338 | [계정을 지울 때 업무 표를 프로젝트 수만큼 훑지 않는다](T338-drop-old-project-foreign-key.md) | 중간 | ✅ 완료 |
| T339 | [세션 무효화 시각 캐시를 맡은 일대로 나눈다](T339-split-session-cutoff-cache.md) | 중간 | ✅ 완료 |
| T340 | [웹 테스트의 다시 시도하는 지연을 한 곳에서 정한다](T340-fixed-random-in-web-tests.md) | 중간 | ✅ 완료 |
| T341 | [계정 삭제와 겹치는 쓰기는 사용자 행부터 잠근다](T341-lock-user-row-first.md) | 중간 | ✅ 완료 |
| T342 | [마이그레이션은 앱의 요청에 먼저 물러나고, 실행기가 다시 한다](T342-migrations-give-way.md) | 중간 | ✅ 완료 |
| T343 | [준비 점검이 실패한 까닭을 로그에 남긴다](T343-log-why-readiness-fails.md) | 중간 | ✅ 완료 |
| T344 | [웹이 BFF와 통신하는 파일을 맡은 일대로 나눈다](T344-split-web-bff-transport.md) | 중간 | ✅ 완료 |
| T345 | [`app/`은 앱을 조립하는 곳만 가져온다](T345-app-only-from-assembly.md) | 중간 | ✅ 완료 |
| T346 | [웹의 스크립트와 스타일을 미리 압축해 보낸다](T346-serve-precompressed-assets.md) | 중간 | ✅ 완료 |
| T347 | [BFF Pod가 내려갈 때 SSE를 나눠 닫는다](T347-spread-sse-closes-on-shutdown.md) | 중간 | ✅ 완료 |
| T348 | [세션을 끝내는 순서와 무효화 시각 캐시의 만료를 테스트로 지킨다](T348-session-end-order-tests.md) | 중간 | ✅ 완료 |
| T349 | [앱 전체를 부르는 테스트를 기능별 파일로 나눈다](T349-split-app-tests-by-feature.md) | 중간 | ✅ 완료 |
| T350 | [세션을 모두 끝내는 요청은 폐기를 다시 하고, 실패해도 SSE를 닫는다](T350-retry-ending-all-sessions.md) | 중간 | ✅ 완료 |
| T351 | [의존 규칙을 막을 예와 막지 않을 예로 지킨다](T351-pin-dependency-rules.md) | 중간 | ✅ 완료 |
| T352 | [누름 효과에 필요한 애니메이션 코드만 싣는다](T352-press-effect-motion-features.md) | 낮음 | ✅ 완료 |
| T353 | [토큰 갱신과 SSR이 넘기는 헤더의 규칙을 테스트로 지킨다](T353-pin-refresh-and-ssr-header-rules.md) | 중간 | ✅ 완료 |
| T354 | [로그인 화면에서 업무 데이터의 코드를 뺀다](T354-signed-in-code-out-of-login.md) | 중간 | ✅ 완료 |
| T355 | [부품이 설정을 이름 그대로 받는다](T355-pass-settings-by-their-names.md) | 중간 | ✅ 완료 |
| T356 | [업무 저장소의 테스트를 부르는 기능에 따라 나눈다](T356-split-task-store-tests.md) | 중간 | ✅ 완료 |
| T357 | [프로젝트별 집계와 업무 상한 확인이 업무 행을 읽지 않고 센다](T357-count-tasks-from-index.md) | 중간 | ✅ 완료 |
| T358 | [오늘을 브라우저의 날짜로만 정하고, 날짜가 바뀌면 따라간다](T358-today-from-the-browser.md) | 중간 | ✅ 완료 |
| T359 | [문서와 그 문서의 파일을 같은 웹 Pod에서 받게 한다](T359-sticky-web-pods-during-rollout.md) | 중간 | ✅ 완료 |
| T360 | [인증의 SQL 저장소를 저장소마다 파일 하나로 나눈다](T360-split-auth-sql-stores.md) | 중간 | ✅ 완료 |
| T361 | [지운 프로젝트를 정리할 때 그 사용자의 업무에서만 찾는다](T361-prune-projects-by-owner.md) | 중간 | ✅ 완료 |
| T362 | [업무와 프로젝트의 저장소가 개수 상한을 이름으로 받는다](T362-stores-take-quotas-by-name.md) | 중간 | ✅ 완료 |
| T363 | [시작 시각이 비어 있는 동안 일정을 적용할 수 없게 한다](T363-block-empty-start-time.md) | 중간 | ✅ 완료 |
| T364 | [createTrpc가 알릴 곳을 만들 때 받는다](T364-tell-create-trpc-whom-to-notify.md) | 중간 | ✅ 완료 |
| T365 | [인증의 메모리 저장소와 계약 테스트를 저장소마다 나눈다](T365-split-auth-memory-stores.md) | 중간 | ✅ 완료 |
| T366 | [업무 저장소를 틀리게 고치면 테스트가 실패하게 한다](T366-cover-task-store-contract-gaps.md) | 중간 | ✅ 완료 |
| T367 | [날짜와 시각을 date-fns 대신 표준 Intl과 Date로 적는다](T367-format-dates-with-intl.md) | 중간 | ✅ 완료 |
| T368 | [진입 스크립트를 받지 못하면 문서를 한 번 새로 연다](T368-reload-on-missing-entry.md) | 중간 | ✅ 완료 |
| T369 | [요청의 날짜는 달력에 있는 날만 받는다](T369-reject-dates-not-on-the-calendar.md) | 중간 | ✅ 완료 |
| T370 | [인사이트의 집계를 축마다 함수로 나눈다](T370-split-insight-aggregation.md) | 중간 | ✅ 완료 |
| T371 | [밀린 업무를 찾을 때 끝낸 업무를 읽지 않는다](T371-index-unfinished-tasks.md) | 중간 | ✅ 완료 |
| T372 | [쓸수록 커지는 업무 목록의 답을 압축해 보낸다](T372-compress-growing-task-lists.md) | 중간 | ✅ 완료 |
| T373 | [새로 더하는 마이그레이션도 잠금과 되돌리기 검사에 걸리게 한다](T373-check-every-migration.md) | 중간 | ✅ 완료 |
| T374 | [바뀐 것이 없는 동기화 요청은 번호만 읽고 끝낸다](T374-skip-empty-delta-reads.md) | 중간 | ✅ 완료 |
| T375 | [폼과 글자 칸을 잇는 코드를 부품 하나로 모은다](T375-form-text-field.md) | 중간 | ✅ 완료 |
| T376 | [인사이트 집계의 경계를 틀리게 고치면 테스트가 실패하게 한다](T376-cover-insight-aggregation-edges.md) | 중간 | ✅ 완료 |
| T377 | [Chrome 테스트 도구가 열린 문서를 모두 기억한다](T377-remember-every-shown-document.md) | 중간 | ✅ 완료 |
| T378 | [여러 업무를 잇달아 누를 때, 되돌아간 저장을 빠짐없이 알린다](T378-announce-every-rolled-back-save.md) | 높음 | ✅ 완료 |
| T379 | [소식 없이 끊긴 실시간 연결을 웹이 알아차려 새로 붙는다](T379-reconnect-silent-live-connection.md) | 중간 | ✅ 완료 |
| T380 | [Redis 스크립트의 키와 인자를 이름으로 넘긴다](T380-name-redis-script-args.md) | 중간 | ✅ 완료 |
| T381 | [목록이 길어도 누름 효과가 화면을 멈추지 않는다](T381-press-effect-without-listeners.md) | 중간 | ✅ 완료 |
| T382 | [끊긴 실시간 연결이 차지한 자리를 같은 탭의 새 연결이 이어받는다](T382-take-over-silent-connection-seat.md) | 중간 | ✅ 완료 |
| T383 | [누르고 있는 Enter가 확인 시트의 확인까지 누르지 않는다](T383-held-enter-presses-once.md) | 높음 | ✅ 완료 |
| T384 | [프로젝트의 업무가 많을 때 화면 밖의 줄은 보일 때 그린다](T384-draw-project-rows-on-screen.md) | 중간 | ✅ 완료 |
| T385 | [설정의 계정 시트를 파일로 나누고, 오류·확인·취소를 한 곳에 모은다](T385-split-account-sheets.md) | 중간 | ✅ 완료 |
| T386 | [js-yaml 취약점으로 실패하는 Dependency audit 해소](T386-js-yaml-audit-override.md) | 높음 | ✅ 완료 |
| T387 | [이미 받아 둔 업무의 상세는 서버의 답을 기다리지 않고 연다](T387-open-known-task-at-once.md) | 중간 | ✅ 완료 |
| T388 | [열려 있는 실시간 연결이 핑마다 자기 자리를 다시 확인한다](T388-recheck-live-connection-seat.md) | 중간 | ✅ 완료 |
| T389 | [글자 칸에서 Enter를 누르고 있어도 폼은 한 번만 제출된다](T389-held-enter-submits-once.md) | 중간 | ✅ 완료 |
| T390 | [인사이트 화면이 계약이 정한 값을 다시 의심하지 않고, 요일을 일곱 값으로 적는다](T390-trust-insights-contract.md) | 중간 | ✅ 완료 |
| T391 | [ws와 semver 취약점으로 실패하는 Dependency audit 해소](T391-ws-semver-audit.md) | 높음 | ✅ 완료 |
| T392 | [시간 시트는 고친 칸만 보낸다](T392-send-only-edited-schedule.md) | 높음 | ✅ 완료 |
| T393 | [상세의 제목은 고친 것만 저장한다](T393-save-only-edited-title.md) | 높음 | ✅ 완료 |
| T394 | [인증 쿠키가 오지 않는 문서에서는 사용자를 BFF에 묻지 않는다](T394-ask-user-only-when-cookies-arrive.md) | 높음 | ✅ 완료 |
| T395 | [브라우저가 쓰기의 허락을 두 시간 기억한다](T395-remember-write-preflight.md) | 중간 | ✅ 완료 |
| T396 | [동기화 범위로 업무를 읽는 규칙을 한 곳에 둔다](T396-tasks-in-scope.md) | 중간 | ✅ 완료 |
| T397 | [준비된 BFF가 하나도 없으면 메일로 알린다](T397-bff-not-ready-alarm.md) | 높음 | ✅ 완료 |
| T398 | [고친 제목은 칸을 나가지 않고 화면을 떠나도 저장한다](T398-save-title-on-leaving.md) | 높음 | ✅ 완료 |
| T399 | [Pod가 함께 여는 SSE 수에 상한을 두고, 메모리를 그 수에 맞춘다](T399-cap-sse-per-pod.md) | 높음 | ✅ 완료 |
| T400 | [Redis로 받은 동기화 소식의 종류를 빠뜨리면 컴파일이 실패한다](T400-handle-every-sync-message-kind.md) | 중간 | ✅ 완료 |
| T401 | [연결이 어떻게 끝나도 SSE 자리가 돌아온다](T401-seats-always-return.md) | 높음 | ✅ 완료 |
| T402 | [웹 테스트의 첫 날짜 형식을 테스트 앞에서 만든다](T402-warm-date-format-before-tests.md) | 높음 | ✅ 완료 |
| T403 | [상세 화면의 제목 칸도 계약의 글자 수 상한을 따른다](T403-cap-detail-title-length.md) | 높음 | ✅ 완료 |
| T404 | [밖에서 API 주소를 불러 BFF에 닿지 않으면 메일로 알린다](T404-outside-api-health-check.md) | 높음 | ✅ 완료 |
| T405 | [사용자 상한에 걸린 SSE도 변경 신호 한 번을 받고 30~55초 뒤 다시 붙는다](T405-signal-sse-over-user-limit.md) | 높음 | ✅ 완료 |
| T406 | [스냅샷 응답의 이름을 뜻에 맞춘다](T406-task-snapshot-response-name.md) | 낮음 | ✅ 완료 |
| T407 | [비밀번호 칸은 넘는 입력을 자르지 않고 상한 문구를 보인다](T407-never-cap-password-inputs.md) | 높음 | ✅ 완료 |
| T408 | [겹쳐 온 준비 점검은 도는 점검 하나의 결과를 함께 받는다](T408-share-overlapping-readiness-check.md) | 높음 | ✅ 완료 |
| T409 | [앱을 열 때 변경을 연결의 첫 신호로 한 번만 당긴다](T409-pull-changes-once-on-open.md) | 중간 | ✅ 완료 |
| T410 | [업무 범위 종류의 뜻을 종류마다 한 곳에 둔다](T410-task-scope-kinds-in-one-table.md) | 중간 | ✅ 완료 |
| T411 | [네이티브 앱(WebView)을 설계한다](T411-native-webview-app-design.md) | 중간 | ✅ 완료 |
| T412 | [앱과 WebView의 엔터프라이즈 아키텍처를 조사해 상세 설계로 쓴다](T412-enterprise-webview-research.md) | 높음 | ✅ 완료 |
| T413 | [앱의 인증을 네이티브 로그인과 웹 세션 넘기기로 바꿔 설계한다](T413-native-to-web-session.md) | 높음 | ✅ 완료 |
| T414 | [회차 작업 지침을 로컬 Claude Code가 따르는 파일로 둔다](T414-claude-code-round-workflow.md) | 중간 | ✅ 완료 |
| T415 | [iOS의 0단계 물음을 시제품으로 잰다](T415-ios-stage-zero-measurements.md) | 높음 | ✅ 완료 |
| T416 | [세션 저장소가 앱 세션에 딸린 웹 세션을 안다](T416-linked-app-and-web-sessions.md) | 높음 | ✅ 완료 |
| T417 | [브리지 계약을 packages/shared에 두고 예시 JSON으로 고정한다](T417-native-bridge-contract.md) | 높음 | ✅ 완료 |
| T418 | [최소 앱 버전을 플랫폼마다 설정으로 정한다](T418-min-app-version-per-platform.md) | 중간 | ✅ 완료 |
| T419 | [iOS 앱의 껍데기를 웹 출처만 여는 WebView로 만든다](T419-ios-web-shell.md) | 중간 | ✅ 완료 |
| T420 | [Android의 0단계 물음을 시제품으로 잰다](T420-android-stage-zero-measurements.md) | 높음 | ✅ 완료 |
| T421 | [웹이 앱 안에서 도는지 아는 방법을 정한다](T421-decide-in-app-detection.md) | 높음 | ✅ 완료 |
| T422 | [앱 세션이 내는 표를 한 번만 쓰게 저장한다](T422-web-ticket-store.md) | 높음 | ✅ 완료 |
| T423 | [웹이 브리지로 앱에 연결을 청한다](T423-web-native-bridge-connection.md) | 높음 | ✅ 완료 |
| T424 | [iOS의 WebShell 주인 객체가 브리지로 initialize에 답한다](T424-ios-web-shell-bridge.md) | 높음 | ✅ 완료 |
| T425 | [Android 앱의 껍데기를 웹 출처만 여는 WebView로 만든다](T425-android-web-shell.md) | 중간 | ✅ 완료 |
| T426 | [회차에서 설계·개발 에이전트를 없애고 리뷰어가 관점별로 본다](T426-reviewer-only-rounds.md) | 중간 | 🚧 진행중 |
| T427 | [PR에서는 비밀값 검사만 돌리고 나머지 CI는 main과 수동 실행으로 옮긴다](T427-skip-slow-pr-ci.md) | 높음 | ✅ 완료 |
| T428 | [웹이 로그아웃을 앱에 알리는 session.end를 계약에 더한다](T428-session-end-contract.md) | 높음 | ✅ 완료 |
| T429 | [앱 세션이 WebView용 표를 받는 auth.issueWebTicket을 더한다](T429-issue-web-ticket.md) | 높음 | ✅ 완료 |
| T430 | [WebView가 표를 웹 세션으로 바꾸는 GET /auth/web-session을 더한다](T430-web-session-endpoint.md) | 높음 | ✅ 완료 |
| T431 | [버전 지원 검사 시험이 PR 트리거가 없는 보안 워크플로를 따라간다](T431-version-check-triggers.md) | 높음 | ✅ 완료 |
| T432 | [웹이 앱에 세션을 다시 이어 달라고 묻는 함수 하나를 둔다](T432-session-reconnect.md) | 높음 | ✅ 완료 |
| T433 | [로그인 확인에서 사용자가 없으면 앱에 세션을 다시 잇게 한다](T433-reconnect-before-load.md) | 높음 | ✅ 완료 |
| T434 | [쓰던 중 세션을 잃으면 앱에 세션을 다시 잇게 한다](T434-reconnect-session-lost.md) | 높음 | ✅ 완료 |
| T435 | [로그아웃하면 앱에 session.end로 알린다](T435-logout-session-end.md) | 높음 | ✅ 완료 |
| T436 | [iOS 앱이 토큰을 Keychain에 두고 다시 깐 뒤에는 지운다](T436-ios-token-vault.md) | 높음 | ✅ 완료 |
| T437 | [iOS·Android 네이티브 테스트를 CI에서 빼고 로컬로 대신한다](T437-skip-ios-ci.md) | 중간 | ✅ 완료 |
| T438 | [iOS 앱이 BFF의 인증 API를 부르는 클라이언트를 둔다](T438-ios-account-api.md) | 높음 | ✅ 완료 |
| T439 | [CI 수동 실행을 PR마다 하지 않고 묶어서 줄인다](T439-group-manual-ci.md) | 중간 | ✅ 완료 |
| T440 | [T439 지침의 모호한 문장 셋을 고친다](T440-manual-ci-wording.md) | 낮음 | ✅ 완료 |
| T441 | [리뷰어 지침에 수동 실행의 예외를 적는다](T441-reviewer-manual-run-exception.md) | 낮음 | ✅ 완료 |
| T442 | [iOS 앱이 세션을 한 곳에서 갱신하고 갱신 키를 먼저 적는다](T442-ios-account-session.md) | 높음 | ✅ 완료 |
| T443 | [iOS 앱이 숨은 WebView로 표를 웹 세션 쿠키로 바꾼다](T443-ios-web-session-opener.md) | 높음 | ✅ 완료 |
| T444 | [iOS 앱에 BFF 주소 설정과 네이티브 로그인 화면을 둔다](T444-ios-login-screen.md) | 높음 | ✅ 완료 |
| T445 | [iOS 앱이 켤 때 로그인 화면과 웹 중 하나를 고르고, 로그인하면 웹 세션을 만든다](T445-ios-app-flow.md) | 높음 | ✅ 완료 |
| T446 | [Android 앱이 토큰을 Keystore 키로 암호화해 둔다](T446-android-token-vault.md) | 높음 | ✅ 완료 |
| T447 | [iOS 앱이 웹의 session.renew와 session.end에 답한다](T447-ios-session-handlers.md) | 높음 | ✅ 완료 |
| T448 | [iOS 앱이 앞으로 나올 때 끝나 가는 앱 세션을 갱신한다](T448-ios-foreground-renewal.md) | 높음 | ✅ 완료 |
| T449 | [Android 앱이 BFF의 인증 API를 부르는 클라이언트를 둔다](T449-android-account-api.md) | 높음 | ✅ 완료 |
| T450 | [Android 앱이 세션을 한 곳에서 갱신하고 갱신 키를 먼저 적는다](T450-android-account-session.md) | 높음 | ✅ 완료 |
| T451 | [Android 앱이 숨은 WebView로 표를 웹 세션 쿠키로 바꾼다](T451-android-web-session-opener.md) | 높음 | ✅ 완료 |
| T452 | [Android 앱에 네이티브 로그인 화면을 둔다](T452-android-login-screen.md) | 높음 | ✅ 완료 |
| T453 | [Android 앱이 웹의 브리지 요청을 받아 답한다](T453-android-bridge.md) | 높음 | ✅ 완료 |
| T454 | [Android 앱이 켤 때 로그인 화면과 웹 중 하나를 고르고, 로그인하면 웹 세션을 만든다](T454-android-app-flow.md) | 높음 | ✅ 완료 |
| T455 | [Android 앱이 웹의 session.renew와 session.end에 답한다](T455-android-session-handlers.md) | 높음 | ✅ 완료 |
| T456 | [Android 앱이 앞으로 나올 때 끝나 가는 앱 세션을 갱신한다](T456-android-foreground-renewal.md) | 높음 | ✅ 완료 |
| T457 | [웹이 쿠키가 바뀌면 앱에 cookies.changed를 알린다](T457-web-cookies-changed.md) | 중간 | ✅ 완료 |
| T458 | [Android 앱이 cookies.changed와 onStop에 쿠키를 디스크에 적는다](T458-android-cookie-flush.md) | 중간 | ✅ 완료 |
| T459 | [iOS 앱에 네이티브 회원가입 화면을 둔다](T459-ios-signup.md) | 높음 | ✅ 완료 |
| T460 | [Android 앱에 네이티브 회원가입 화면을 둔다](T460-android-signup.md) | 높음 | ✅ 완료 |
| T461 | [iOS 앱이 켤 때 최소 버전을 읽고 너무 낡았으면 막는다](T461-ios-minimum-version.md) | 중간 | ✅ 완료 |
| T462 | [Android 앱이 켤 때 최소 버전을 읽고 너무 낡았으면 막는다](T462-android-minimum-version.md) | 중간 | ✅ 완료 |
| T463 | [앱 안의 웹 설정이 비밀번호 변경과 계정 삭제를 앱 화면으로 연다](T463-web-account-open.md) | 높음 | ✅ 완료 |
| T464 | [iOS 앱 세션이 비밀번호 변경과 계정 삭제를 부른다](T464-ios-account-actions.md) | 높음 | ✅ 완료 |
| T465 | [iOS 앱이 account.open으로 비밀번호 변경과 계정 삭제 화면을 연다](T465-ios-account-screens.md) | 높음 | ✅ 완료 |
| T466 | [Android 앱 세션이 비밀번호 변경과 계정 삭제를 부른다](T466-android-account-actions.md) | 높음 | ✅ 완료 |
| T467 | [Android 앱이 account.open으로 비밀번호 변경과 계정 삭제 화면을 연다](T467-android-account-screens.md) | 높음 | ✅ 완료 |
| T468 | [일괄 시뮬레이터 점검에서 나온 iOS 시험의 빈틈을 메운다](T468-native-test-gaps.md) | 중간 | ✅ 완료 |
| T469 | [Android 계정 화면의 늦게 끝난 명령이 새 세션을 건드리지 않게 한다](T469-android-account-run.md) | 높음 | ✅ 완료 |
| T471 | [Android 앱이 렌더러가 죽거나 첫 문서를 못 받으면 되살리거나 오류 화면을 보인다](T471-android-web-recovery.md) | 높음 | ✅ 완료 |
| T472 | [iOS 앱이 웹 프로세스가 죽거나 첫 문서를 못 받으면 다시 읽거나 오류 화면을 보인다](T472-ios-web-recovery.md) | 높음 | ✅ 완료 |
| T474 | [브리지 계약에 탭바와 뒤로 가기 이벤트를 더한다](T474-bridge-chrome-contract.md) | 높음 | ✅ 완료 |
| T475 | [웹이 앱 탭바 자리를 비우고 앱이 누른 탭과 탭바 높이를 받는다](T475-web-native-tabs.md) | 높음 | ✅ 완료 |
