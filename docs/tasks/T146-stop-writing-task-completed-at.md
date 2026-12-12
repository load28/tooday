# T146 — 읽지 않는 tasks.completed_at 쓰기 제거 (컬럼 삭제 1단계)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`tasks.completed_at`은 0001 마이그레이션(`apps/bff/src/platform/db/migrations.ts:66`)부터 있는 nullable `timestamptz` 컬럼이다.
SQL 어댑터만 이 컬럼에 쓴다.

- `apps/bff/src/modules/task/adapters/sql.ts:87`: status 패치 때 `done`이면 지금 시각, 아니면 `null`
- `apps/bff/src/modules/task/adapters/sql.ts:313`: 생성 때 `null`

읽는 곳은 없다. `Task` 계약에도 없고, 메모리 어댑터는 이 컬럼을 두지 않는다. T050은 인사이트에 이 컬럼을 쓰지 않기로
했다(timestamptz라 로컬 날짜로 바꾸려면 사용자 시간대가 필요). T087 작업 로그도 "읽는 곳이 없어 어떤 테스트도 확인하지
않는다"고 적었다. 그래서 status 패치마다 아무도 읽지 않는 값을 계산해 쓰고, 패치 컬럼 함수에는 이 값 하나 때문에 `now`
인자가 붙어 있다.

사용자 결정(2026-12-13): 두 단계로 삭제한다. 먼저 쓰는 코드를 없애고, 다음 회차에 마이그레이션으로 컬럼을 지운다.
[db-migrations.md](../conventions/db-migrations.md)의 "컬럼·테이블 삭제: 1차 코드에서 사용 제거, 2차 컬럼 삭제"와 "한 배포에서
컬럼 삭제와 그 컬럼을 쓰지 않는 코드를 함께 내보내기 금지"를 그대로 따른다.

## 작업 내용

이 태스크는 1단계(코드에서 사용 제거)만 한다. 컬럼과 마이그레이션은 건드리지 않는다.

- `sql.ts`: status 패치는 `{ status }`만 쓴다. `now`를 쓰던 곳이 이것뿐이라 `TASK_PATCH_COLUMNS`의 함수 모양과
  `toTaskColumns`에서 `now` 인자를 뺀다(`update()`의 `now`는 `updated_at`에 그대로 쓴다). 생성 insert에서
  `completed_at: null`을 지운다(컬럼이 nullable이고 기본값이 없어 넣지 않아도 `null`이다).
- `schema.ts`: `TasksTable`에서 `completed_at`을 지운다. Kysely는 이 인터페이스로 쿼리를 컴파일 타임에 검사하므로, 코드가
  이 컬럼에 다시 쓰면 insert는 타입 오류가 난다. 컬럼은 DB에 남는다(nullable이라 쓰지 않아도 삽입이 된다).

바뀌지 않는 것: API 응답, 화면, 메모리 어댑터, 마이그레이션 목록.

롤링 호환: 배포 중 옛 Pod는 계속 이 컬럼에 쓰고 새 Pod는 쓰지 않는다. 컬럼이 남아 있으니 둘 다 동작한다. 새 코드는
컬럼이 없어도 동작한다(아래 검증 2). 그래서 다음 회차의 컬럼 삭제는 이 코드가 모두 배포된 뒤 안전하다.

새 테스트는 두지 않는다. "컬럼에 쓰지 않는다"를 런타임에 확인하려면 이 컬럼을 직접 읽어야 하는데, 그 테스트는 다음
회차에 컬럼을 지우면 곧바로 깨져 지워야 하는 임시 테스트가 된다. 대신 지킴은 둘로 한다.

1. 컴파일 타임: 스키마 타입에서 컬럼을 지웠으므로 insert에 다시 쓰면 `tsc`가 실패한다.
2. 2단계 이후: 컬럼이 없으면 이 컬럼에 쓰는 어떤 코드도 PostgreSQL 오류 42703으로 기존 SQL 어댑터 테스트에서 실패한다.

알려진 빈틈: status 패치 함수에 `completed_at`을 다시 넣으면 `tsc`가 잡지 못한다. 반환이 `{} | {...}` 조건식이라
TypeScript의 여분 속성 검사가 적용되지 않는다. 이 빈틈은 2단계에서 위 2번이 막는다. 패치 함수 반환을 정확한 타입으로
묶는 일은 목적이 달라 이 태스크에 넣지 않는다.

다음 회차(2단계): 새 마이그레이션 `0009`로 `tasks.completed_at`을 지운다(`down`은 컬럼을 다시 추가). PostgreSQL
`ALTER TABLE … DROP COLUMN`은 행을 다시 쓰지 않고 컬럼을 보이지 않게만 한다.

## 완료 기준

- [x] `grep -rn completed_at apps/bff/src`가 `migrations.ts`의 0001 한 줄만 보인다
- [x] 생성 insert에 `completed_at`을 되살리면 `tsc`가 실패한다
- [x] 테스트 DB에서 컬럼을 지운 상태로도 task 모듈 SQL 테스트가 통과한다(검증 후 컬럼을 되돌린다)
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

- 2026-12-13: 아키텍처 설계(34회차). 초안 diff를 origin/main 4ae8271에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. `grep -rn completed_at apps/bff/src`는 `migrations.ts:66` 한 줄만 보인다.
  생성 insert에 `completed_at: null`을 되살리면 `tsc`가 TS2353으로 실패하는 것을 확인했다. 테스트 DB에서
  `alter table tasks drop column completed_at` 뒤 task 모듈 테스트 107 pass / 0 fail, 확인 뒤 컬럼을 되돌렸다.
  bff typecheck, `biome check`(2파일), bff 전체 테스트 620개 중 588 pass / 32 skip(Redis) / 0 fail(PG16 로컬).
