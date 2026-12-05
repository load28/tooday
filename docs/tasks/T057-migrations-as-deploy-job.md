# T057 — DB 마이그레이션을 배포 단계 Job으로 분리 + 롤링 호환 규칙

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- `apps/bff/src/index.ts:31-34` — 모든 Pod가 부팅 때 `migrateToLatest`를 돈다. Kysely 잠금으로 동시 실행은
  안전하지만, 마이그레이션이 길면 모든 Pod 기동이 늦어지고 실패하면 재시작을 반복한다.
- 롤링 배포 중 옛 Pod가 재시작하면 DB에는 옛 코드가 모르는 마이그레이션이 있다. Kysely Migrator는 이때
  "이전에 실행된 마이그레이션이 없다"로 실패한다 — 옛 Pod가 다시 뜨지 못한다.
- 롤링 배포 중에는 옛 코드와 새 코드가 같은 스키마를 쓴다. 호환 규칙이 문서에 없다.

## 작업 내용

- 마이그레이션 전용 진입점 `apps/bff/src/migrate.ts`(`bun run migrate`)를 만든다. 쿠버네티스 Job(Argo CD PreSync 훅)이 이것을 돌린다.
- `BFF_MIGRATE_ON_BOOT`(개발 기본 true, 프로덕션 기본 false). false면 부팅 때 코드의 마이그레이션이 DB에
  모두 적용됐는지만 확인하고, 빠진 것이 있으면 기동을 거부한다. DB에 더 새로운 마이그레이션이 있는 것은 허용한다(롤링 중 옛 Pod).
- 무중단 스키마 변경 규칙(expand → 배포 → contract)을 `docs/conventions/db-migrations.md`에 둔다.

## 완료 기준

- [x] `bun run migrate`가 마이그레이션만 적용하고 종료
- [x] 프로덕션 부팅은 마이그레이션을 실행하지 않고, 빠진 마이그레이션이 있으면 기동 실패
- [x] DB가 앞선 경우 옛 코드도 기동
- [x] 테스트·typecheck 통과

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자

## 작업 로그

- 2026-12-05: 태스크 생성.
- 2026-12-05: `src/migrate.ts`(`bun run migrate`), `BFF_MIGRATE_ON_BOOT`, 부팅 시 `pendingMigrations` 확인,
  `docs/conventions/db-migrations.md`. 검증: bff typecheck, bff test 483 pass / 24 skip / 0 fail,
  `bun run migrate` 실행 → `migrations_applied applied=[]`, `BFF_MIGRATE_ON_BOOT=false`로 기동 → `database_ready migrateOnBoot=false`.
- 2026-12-05: 배포 매니페스트(T062)를 쓰며 PreSync 훅 대신 Sync 훅 + sync wave(설정·비밀 -1 → Job 0 → 앱 1)로 바꿨다.
  PreSync는 일반 리소스보다 먼저 돌아 첫 배포 때 Job이 읽을 설정·비밀이 없다. 마이그레이션 규칙 문서도 갱신.
