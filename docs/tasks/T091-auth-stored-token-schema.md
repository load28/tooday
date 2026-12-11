# T091 — auth Redis 어댑터의 저장 토큰을 스키마로 검증

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/auth/adapters/redis.ts`는 토큰 키 값을 `interface StoredToken`으로 선언하고,
`rotate()`와 `revoke()`에서 `JSON.parse(raw) as StoredToken`으로 검증 없이 단언했다. 필드가 빠졌거나 타입이
틀린 레코드면 `userId`가 undefined인 채 회전이 진행되거나 `revokeSession(undefined)`가 불렸다.

## 작업 내용

- T090과 같은 방식으로 `storedTokenSchema`(valibot `v.object`)를 두고 `type StoredToken = v.InferOutput<…>`로
  타입을 파생한다. 선택 필드 `sessionCreatedAt`·`supersededAt`은 `v.optional`이다.
- 두 호출부를 `v.parse(storedTokenSchema, JSON.parse(raw))`로 바꾼다. 기존 필드별 주석은 해당 스키마 항목 위로 옮기고
  새 주석은 더하지 않는다.
- `safeParse`로 null을 돌려주지 않는다. null은 "토큰 없음"과 구분되지 않아 데이터 손상이 조용한 로그아웃으로 묻힌다.
  `rotate()`가 예상 밖 상태에서 이미 예외를 던지는 것과 같은 fail-closed다.
- 이 코드(`JSON.stringify`)와 Lua(`cjson.encode`)가 쓰는 레코드는 지금과 똑같이 동작한다. 달라지는 것은 손상된
  레코드뿐이다.
  - 로그아웃: main에서는 `revokeSession(undefined)`가 `session:undefined` 키만 지우고 성공을 돌려줘, 서버 세션이
    살아 있는 채 실패가 숨었다. 이제 예외로 드러난다. 서버 폐기가 실패하면 쿠키를 지우지 않는 기존 경로(JSON 손상,
    Redis 장애)가 필드 타입이 틀린 레코드까지 넓어진다.
  - 회전: 검증은 Lua 커밋 뒤에 일어나므로, 검증이 실패하면 새 토큰은 저장되지만 클라이언트에 가지 않아 다시
    로그인해야 한다. Lua 전에 GET으로 검증하는 안은 경쟁 조건과 왕복이 늘어 채택하지 않는다.
- 서버 폐기가 실패할 때 로그아웃이 무엇을 할지는 인증 정책 결정이라 이 태스크 범위가 아니다(사용자 결정 후속 후보).

## 완료 기준

- [x] `as StoredToken` 단언이 없고 `StoredToken`은 스키마에서 파생된다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과
- [x] auth 테스트(Redis 통합 포함) 통과

## 대화 기록

> **Claude**: T091 설계에 동의하고, 로그아웃 쪽 영향 하나를 PR에 적자고 제안합니다.
>
> - **스키마와 두 호출부:** 설계대로 동의합니다. 이 코드(`JSON.stringify`)와 Lua(`cjson.encode`)가 쓰는 값은 모두 문자열·숫자·불리언이고, 선택 필드 두 개는 없을 때 키 자체가 빠지므로 `v.optional`과 맞습니다.
> - **rotate:** 이미 지금도 `sessionId`·`userId`·`absoluteExpiresAt`이 없으면 Lua 스크립트가 문자열 연결·비교에서 오류를 내고 예외로 끝납니다. 그래서 바뀌는 건 타입이 틀린 값 정도이고, `v.parse`로 던지는 쪽이 지금 동작과 결이 같습니다.
> - **revoke(로그아웃) 영향:** `logout`은 `revoke()` 다음 줄에서 쿠키를 지웁니다(router.ts 143-147). 손상된 레코드면 지금은 `revokeSession(undefined)`가 아무 일 없이 지나가 로그아웃이 성공하는데, 바뀐 뒤에는 예외로 쿠키가 지워지지 않아 사용자가 로그아웃을 못 합니다. 이 차이를 PR에 명시하겠습니다.
> - **제 의견:** 그래도 `revoke`에서 null로 삼키는 것보다 던지는 게 맞다고 봅니다. 대신 "서버 폐기 실패와 상관없이 쿠키는 지운다"는 로그아웃 순서 문제는 목적이 다른 별도 후속 후보로 남기는 걸 제안합니다.
>
> 이대로 합의되면 구현하겠습니다.

## 작업 로그

- 2026-12-11: `storedTokenSchema`를 두고 두 호출부를 `v.parse`로 바꿨다. typecheck·check·lint:deps 통과,
  로컬 PostgreSQL 16·Redis로 bff 전체 테스트 542 pass·0 skip·0 fail(auth 104 pass).
