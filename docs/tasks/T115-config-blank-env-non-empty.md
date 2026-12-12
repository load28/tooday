# T115 — 빈 env 판정을 nonEmpty 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/bff/src/platform/config.ts`에는 "공백만 있는 env 값은 미설정으로 본다"는 규칙을 담은 `nonEmpty`(230행)가 있고,
`loadDatabaseUrl`·`assertProductionConfig`·`loadCookieNames` 등이 이것을 쓴다. 그런데 같은 규칙을 직접 다시 쓴 곳이 네 군데 있다.

- `readQuota`(127행)와 `readNonNegativeNumber`(184행): `raw === undefined || raw.trim() === ''`이면 기본값.
- `readPreviousJwtSecret`(159행): `env.BFF_JWT_SECRET_PREVIOUS?.trim()`이 비면 `null`.
- `readBooleanFlag`(210행): `env[name]?.trim().toLowerCase()`가 `undefined`이거나 `''`이면 기본값.

네 곳 모두 `nonEmpty`와 같은 판정이지만 모양이 제각각이라, 규칙을 바꾸거나 읽을 때 다섯 곳을 맞춰 봐야 한다.

또 기존 테스트는 이 판정의 일부만 본다. 설계에서 `readQuota`가 빈 값·공백을 기본값으로 보지 않게 하거나,
`readNonNegativeNumber`가 공백만 있는 값을 기본값으로 보지 않게 하거나, `BFF_JWT_SECRET_PREVIOUS`를 trim하지 않게 바꿔도 bff 테스트가 모두 통과했다.

## 작업 내용

- 네 함수가 env 값을 `nonEmpty(env[name])`(`readPreviousJwtSecret`은 `nonEmpty(env.BFF_JWT_SECRET_PREVIOUS)`)로 읽고, `null`이면 지금처럼 기본값(또는 `null`)을 돌려준다.
- `readBooleanFlag`는 `nonEmpty`로 읽은 값을 `toLowerCase()`한 `flag`로 `'true'`·`'false'`를 비교한다.
- 그 뒤의 검증과 오류 메시지는 그대로 둔다.
- `config.test.ts`에 `loadConfig — 빈 env 값` 묶음을 더한다. 빈 값·공백만 있는 값이면 숫자(`BFF_PORT`)·쿼터(`BFF_QUOTA_TASKS_PER_USER`)·
  불리언(`BFF_LEGACY_COOKIE_FALLBACK`, 기본 true)·이전 JWT 키가 기본값을 쓰고, 앞뒤 공백이 있으면 떼고 읽는지 본다.

바뀌지 않는 것:

- 네 env 모두 결과가 같다. `nonEmpty`는 지금 쓰던 `trim()`과 같은 판정이다(공백만 있으면 미설정, 아니면 trim한 값).
- 숫자 env는 이제 trim한 문자열을 `Number`에 넘기지만 값은 같다. `Number`는 앞뒤 공백을 스스로 무시하고, 그 공백 집합이 `trim()`이 떼는 집합과 같다.
  Bun과 Node에서 U+0000~U+FFFF 전체로 `Object.is(Number(c + '5' + c), Number((c + '5' + c).trim()))`를 확인했다(불일치 0).
- `BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET`·`REDIS_URL` 등 지금 trim하지 않는 env는 이번 범위가 아니다. 그것을 `nonEmpty`로 바꾸면 동작이 바뀐다.

근거:

- ECMA-262 `String.prototype.trim`: 앞뒤의 WhiteSpace와 LineTerminator를 뗀다.
- ECMA-262 `StringToNumber`: `StringNumericLiteral` 문법의 앞뒤 `StrWhiteSpace`(WhiteSpace·LineTerminator)를 허용해 무시한다.

## 완료 기준

- [x] `config.ts`에서 env 값의 빈 판정이 `nonEmpty` 한 곳에만 있다
- [x] 새 테스트가 main 코드에서도 통과하고, 네 함수 중 어느 하나의 빈 판정이나 trim을 바꾸면 실패한다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: `readQuota`·`readNonNegativeNumber`·`readPreviousJwtSecret`·`readBooleanFlag`의 빈 값 판정을 `nonEmpty`로 바꾸고, 빈 env·앞뒤 공백 테스트를 더했다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
