# T104 — 프로덕션 시크릿 강도 검사를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/platform/config.ts`의 세 시크릿이 프로덕션에서 같은 두 검사를 각자 반복한다. 개발용 기본값이면
거부하는 검사와, UTF-8로 32바이트 미만이면 거부하는 검사다.

- `BFF_JWT_SECRET`: `assertProductionConfig`
- `BFF_JWT_SECRET_PREVIOUS`: `readPreviousJwtSecret`
- `BFF_EMAIL_HASH_SECRET`: `loadEmailHashSecret`

메시지 틀도 셋이 같다(`${name}에 개발용 기본값을 쓸 수 없다.`, `${name}는 32바이트 이상이어야 한다.`). 값이 32인 하한
상수도 `MIN_JWT_SECRET_BYTES`와 export된 `MIN_EMAIL_HASH_SECRET_BYTES` 두 개로 나뉘어 있다. "프로덕션 시크릿의 강도"라는
한 규칙이 세 곳에 흩어져 있어, 한 곳만 바뀌면 나머지와 어긋날 수 있다.

지금 테스트는 메시지를 일부만 본다. `toContain`이나 `toThrow`로 시크릿 이름, `/개발용 기본값/`, `/32바이트/` 같은
부분 문자열만 확인한다. 그래서 이 부분 문자열이 남는 변경, 예를 들어 조사 `에`를 `는`으로 바꾸는 변경은 지금 테스트가
잡지 못한다.

## 작업 내용

- `export const MIN_SECRET_BYTES = 32`와 `assertStrongSecret(name, value, devDefault)`를 둔다. 두 검사와 메시지는
  지금과 같은 순서, 같은 문자열이다.
- 세 자리의 두 검사를 `assertStrongSecret` 호출로 바꾼다. `BFF_JWT_SECRET_PREVIOUS`는 지금처럼 프로덕션에서만 부른다.
- 두 하한 상수를 `MIN_SECRET_BYTES` 하나로 합치고, `config-email-hash.test.ts`는 import 이름만 바꾼다.
- `config.test.ts`에 `it.each` 테스트 3건을 더한다. 시크릿마다 개발용 기본값과 31바이트 값이 정확한 메시지로 거부되고,
  32바이트 값은 통과하는지 본다.

바뀌지 않는 것:

- "프로덕션에서 필수다" 검사와 "`BFF_JWT_SECRET_PREVIOUS`가 `BFF_JWT_SECRET`와 같다" 검사는 메시지가 시크릿마다 달라
  각 자리에 그대로 둔다.
- 각 시크릿의 검사 순서와 메시지 문자열은 전과 같다.

근거:

- RFC 7518 §3.2: HS256에는 해시 출력 크기(256비트) 이상의 키를 써야 한다(MUST). https://www.rfc-editor.org/rfc/rfc7518#section-3.2
- RFC 2104 §3: 해시 출력 길이 L바이트보다 짧은 키는 강하게 비권장한다. https://www.rfc-editor.org/rfc/rfc2104#section-3
- 이메일 해시도 HMAC-SHA256(`security-events.ts`)이라 JWT 시크릿과 같은 32바이트 하한이 맞는다.

## 완료 기준

- [x] 개발용 기본값 검사와 바이트 하한 검사가 `config.ts`에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 `config.ts`에서도 통과한다
- [x] bff `tsc --noEmit`, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **Claude**: 주간 사용량이 19%라 새 아키텍처 세션으로 13회차를 시작할게요.
>
> **Claude**: 13회차 설계가 나왔어요. 지금 개발 세션 두 개를 새로 띄워요.
>
> - **T104 (bff):** 시크릿 세 개마다 반복되던 강도 검사(개발 기본값 차단, 32바이트 하한)를 `assertStrongSecret` 하나로 모아요. 같은 값의 하한 상수 두 개도 `MIN_SECRET_BYTES` 하나로 합쳐요.
> - **T105 (web):** 두 화면이 각자 다루던 "프로젝트 없음" 키를 `ProjectSheet` 컴포넌트 안에 가둬요. 이제 화면은 projectId와 null만 다뤄요.
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.

## 작업 로그

- 2026-12-11: `assertStrongSecret`과 `MIN_SECRET_BYTES`로 세 시크릿의 강도 검사를 모으고 테스트 3건을 더했다. 검증: bff tsc,
  `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트 553개(실패 0)를 돌렸다.
  새 테스트는 바꾸기 전 `config.ts`에서도 통과했다.
