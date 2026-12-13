# T148 — tasks.completed_at 컬럼 삭제 (컬럼 삭제 2단계)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

T146(main `50e39da`)이 1단계로 `tasks.completed_at`에 쓰는 코드를 없앴다. 이제 이 컬럼을 읽거나 쓰는 코드는 없고,
정의만 0001 마이그레이션(`apps/bff/src/platform/db/migrations.ts:66`)에 남아 있다. `schema.ts`의 `TasksTable`에서도
이미 빠졌다. 그래서 DB 컬럼과 Kysely 스키마 타입이 어긋나 있다.

사용자 결정(2026-12-13): 두 단계로 삭제한다. 이 태스크는 2단계(컬럼 삭제)다.
[db-migrations.md](../conventions/db-migrations.md)의 "컬럼·테이블 삭제: 1차 코드에서 사용 제거, 2차 컬럼 삭제"를 따른다.

롤링 호환: `images.yml`은 main 커밋마다 그 SHA로 이미지를 만들어 운영 오버레이로 올리고, Argo CD는 마이그레이션 Job을
앱보다 먼저 돌린다. T146은 이미 main에 따로 들어갔으므로, 이 마이그레이션이 도는 배포의 옛 Pod는 T146 이후 코드다.
그 코드는 컬럼이 없어도 동작한다(T146 작업 로그 검증 2). 그래서 "한 배포에 컬럼 삭제와 사용 제거를 함께" 금지에 걸리지 않는다.

PostgreSQL 문서 [ALTER TABLE Notes](https://www.postgresql.org/docs/16/sql-altertable.html): "The DROP COLUMN form does not
physically remove the column, but simply makes it invisible to SQL operations." 행을 다시 쓰지 않으므로 `ACCESS EXCLUSIVE`
잠금은 카탈로그 변경 동안만 잡힌다.

## 작업 내용

- `migrations.ts`: `0009_drop_task_completed_at` 추가. `up`은 `tasks`에서 `completed_at`을 지우고, `down`은 nullable
  `timestamptz`로 다시 추가한다(값은 돌아오지 않는다. 읽는 곳이 없어 잃는 것이 없다). 이미 배포된 0001~0008은 고치지 않는다.
- `migrations.test.ts`(새): 마이그레이션을 끝까지 적용한 `tasks`의 컬럼 목록이 `TasksTable` 타입의 컬럼과 같은지 확인한다.
  기대값은 `satisfies Record<keyof TasksTable, true>` 객체의 키라서, 타입에 컬럼이 늘거나 줄면 `tsc`가 먼저 실패하고,
  마이그레이션이 타입과 어긋나면 테스트가 실패한다. DB와 스키마 타입이 같은 계약을 가리키게 하는 장치다.

바뀌지 않는 것: API, 화면, 메모리 어댑터, SQL 어댑터 코드, `schema.ts`.

기각한 대안:
- 0001에서 컬럼 정의를 지우기: 이미 배포된 마이그레이션은 고치지 않는다는 규칙에 어긋나고 기존 DB에는 적용되지 않는다.
- `not.toContain('completed_at')`만 확인하는 테스트: `tasks` 테이블이 없어도 통과한다. 컬럼 전체를 타입과 맞춘다.

## 완료 기준

- [x] 새 DB에 끝까지 적용하면 `tasks`에 `completed_at`이 없고, `migrateDown` 한 번이면 다시 생기며, 다시 올리면 없어진다
- [x] 0009를 목록에서 빼거나 `up`을 비우면 `migrations.test.ts`가 실패한다(새 테스트 DB에서)
- [x] `TasksTable`에 `completed_at`을 되살리면 `tsc`가 실패한다
- [x] bff typecheck, `biome check`, bff 전체 테스트 통과(PG_TEST_URL)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 서비스 준비중이라 변경해도 됨
>
> [중략]
>
> **Claude**: completed_at 컬럼은 두 단계로 지울까요? 옛 해시 9줄은 "main 해시로 교체"로 기록해 두었습니다.
>
> completed_at을 쓰는 코드 위치입니다.
> ```ts
> // apps/bff/src/modules/task/adapters/sql.ts:87
> status: ({ status }, now) => (status === undefined ? {} : { status, completed_at: status === 'done' ? now : null }),
> // apps/bff/src/modules/task/adapters/sql.ts:313
> completed_at: null,
> ```
> 컬럼 정의는 `platform/db/migrations.ts:66`(0001)과 `db/schema.ts:68`에 있습니다.
>
> 1. **두 단계로 삭제 (추천):** 먼저 쓰는 코드를 없애고, 다음 회차에 0009 마이그레이션으로 컬럼을 지웁니다. `docs/conventions/db-migrations.md`에 적힌 순서(코드에서 먼저 빼고, 그다음 컬럼 삭제)를 그대로 따르므로 예외가 생기지 않습니다.
> 2. **한 PR로 삭제:** 단계는 줄지만, 같은 배포에 둘을 함께 넣지 말라는 금지 규칙에 어긋납니다. 출시 전이라 실제 위험은 없지만 규칙에 예외를 하나 만드는 셈입니다.
> 3. **그대로 둠:** 읽지 않는 값이 계속 쌓이고, 메모리 어댑터와도 계속 어긋납니다.
>
> PostgreSQL 문서에 따르면 `DROP COLUMN`은 컬럼을 실제로 지우지 않고 보이지 않게만 합니다. 데이터도 없으니 걸리는 잠금도 짧습니다.
>
> **사용자**: 추천대로
>
> [중략]
>
> **사용자**: 주간한고 70프로까지 회차를 진행하자

## 작업 로그

- 2026-12-13: 아키텍처 설계(35회차). 초안 diff를 origin/main 50e39da에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 origin/main 50e39da에 그대로 적용했다. 새 DB에서 `migrateToLatest` 뒤 `completed_at` 0개,
  `migrateDown` 한 번(0009) 뒤 1개, 다시 올리면 0개다. 새 테스트 DB에서 0009를 목록에서 빼거나 `up`을 비우면
  `migrations.test.ts`가 1 fail, `TasksTable`에 `completed_at`을 되살리면 `tsc`가 TS1360으로 실패하는 것을 확인했다.
  bff typecheck, `biome check`(2파일), bff 전체 테스트 621개 중 589 pass / 32 skip(Redis) / 0 fail(PG16 로컬, 전용 테스트 DB).
