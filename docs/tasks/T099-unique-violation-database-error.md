# T099 — 유니크 위반 판별을 pg의 DatabaseError로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/auth/adapters/sql.ts`의 `isUniqueViolation`은 같은 이메일 동시 가입(T066)에서 늦은 쪽의
유니크 제약 위반을 `EMAIL_TAKEN`으로 바꾸는 판별이다. 지금은 에러 모양을 짐작해
`(error as { code?: unknown }).code === '23505'`로 단언한다. pg 드라이버는 서버 에러를 `DatabaseError` 클래스로
던지고, 이 클래스가 `code`(SQLSTATE)를 타입에 선언하고 있다. 드라이버가 선언한 타입을 두고 모양을 따로 단언할
이유가 없다.

## 작업 내용

- sql.ts에 `import { DatabaseError } from 'pg'`를 더한다.
- `isUniqueViolation`을 `error instanceof DatabaseError && error.code === '23505'`로 바꾼다.

바뀌지 않는 것:

- 같은 이메일로 동시에 가입하면 늦은 쪽은 여전히 `EMAIL_TAKEN`을 받는다(T066).
- Kysely의 PostgreSQL 드라이버는 pg 에러를 `extendStackTrace`로 stack만 덧붙여 같은 객체로 다시 던진다.
  그래서 `instanceof`가 유지된다.
- pg는 이미 bff 의존이라 새 패키지가 없다.
- `pg`가 내보내는 `DatabaseError`는 pg 클라이언트가 쓰는 pg-protocol의 클래스와 같은 객체다. bun에서
  `import { DatabaseError } from 'pg'`와 pg의 `lib/`에서 `require('pg-protocol')`한 값이 같음을 확인했다.

근거:

- PostgreSQL 16 Error Codes 부록: `23505`는 `unique_violation`이다.
  https://www.postgresql.org/docs/16/errcodes-appendix.html
- node-postgres 소스: `pg/lib/index.js`가 pg-protocol의 `DatabaseError`를 내보내고, pg-protocol의 parser가
  서버 에러 메시지를 `DatabaseError`로 만든다. `@types/pg`는 이 클래스를 `code: string | undefined`로 선언한다.
  https://github.com/brianc/node-postgres/blob/master/packages/pg/lib/index.js

## 완료 기준

- [x] `isUniqueViolation`에 타입 단언이 없다
- [x] bff `tsc --noEmit`, `biome check`, `lint:deps` 통과
- [x] 로컬 PostgreSQL 16에서 bff 전체 테스트 통과, T066 동시 가입 테스트 포함
- [x] 판별 코드를 틀린 값으로 바꾸면 T066 동시 가입 테스트가 실패한다

## 대화 기록

> **Claude**: 주간 사용량이 14%라서 10회차를 바로 시작했습니다. 새 아키텍처 세션이 PR 2개를 설계하는 중입니다.
>
> **Claude**: 10회차 설계가 나왔습니다. 새 개발 세션 두 곳에 하나씩 넘겼습니다.
>
> - **T098:** bff의 tRPC 에러 포맷터 테스트에 남은 캐스트 3곳을 없앱니다. 테스트 입력을 손으로 쓴 가짜 값 대신, tRPC가 실제로 만드는 기본 shape와 같게 만듭니다.
> - **T099:** 가입 시 이메일 중복을 판별하는 코드에서 에러 모양을 짐작해 단언하던 부분을 바꿉니다. pg 드라이버가 선언한 `DatabaseError` 클래스로 확인하게 합니다.
>
> [중략]
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.
>
> - **런타임 동일성:** bun에서 `import { DatabaseError } from 'pg'`가 pg 클라이언트가 쓰는 pg-protocol의 클래스와 같은 객체임을 직접 확인했습니다.
> - **생성 지점:** pg-protocol parser가 서버 에러 메시지를 `DatabaseError`로 만들고, `code`를 `string | undefined`로 선언합니다.
> - **Kysely:** `extendStackTrace`가 같은 에러 객체에 stack만 덧붙여 다시 던지므로 `instanceof`가 유지됩니다.
>
> **Claude**: T099도 개발이 설계에 그대로 동의해서 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: `isUniqueViolation`을 pg의 `DatabaseError` 판별로 바꿨다. 검증: bff tsc, `biome check`, `lint:deps` 통과.
  로컬 PostgreSQL 16 임시 클러스터로 bff 전체 테스트 546개(통과 514, 건너뜀 32, 실패 0)를 돌렸다. 판별 코드를
  `'XXXXX'`로 바꾸면 T066 동시 가입 테스트 하나만 실패하는 것을 확인하고 되돌렸다.
