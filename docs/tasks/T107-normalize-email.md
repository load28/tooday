# T107 — 이메일 정규화를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

이메일 정규화 규칙 `email.trim().toLowerCase()`가 bff 여섯 곳에 같은 식으로 흩어져 있다.

- `apps/bff/src/modules/auth/adapters/memory.ts:27` `create`
- `apps/bff/src/modules/auth/adapters/memory.ts:48` `verifyCredentials`
- `apps/bff/src/modules/auth/adapters/sql.ts:25` `create`
- `apps/bff/src/modules/auth/adapters/sql.ts:48` `verifyCredentials`
- `apps/bff/src/modules/auth/password-policy.ts:12` `isEmailLocalPart`
- `apps/bff/src/platform/security-events.ts:49` `createEmailHasher`

이 규칙이 계정 조회 키, 이메일 유니크 키, 보안 이벤트의 emailHash, 로그인 이메일 레이트 리밋 키를 서로 맞춘다.
`createEmailHasher`의 주석도 emailHash와 리밋 키가 같은 값이어야 대조할 수 있다고 적고 있다. 한 곳만 바뀌면 같은
사람이 다른 계정 키나 다른 리밋 키로 갈라질 수 있다.

지금 테스트가 못 잡는 변경은 `verifyCredentials`에서 정규화를 빼는 것 하나다. 기존 스토어 계약 테스트는 소문자
이메일로만 로그인하기 때문이다. 생성, 비밀번호 정책, 해시 쪽에서 정규화를 빼면 기존 테스트가 실패한다.

## 작업 내용

- 새 파일 `apps/bff/src/platform/email.ts`에 `normalizeEmail(email)`을 둔다. 본문은 지금 식 `email.trim().toLowerCase()`
  그대로다.
- 여섯 곳을 `normalizeEmail(email)` 호출로 바꾸고 `#bff/platform/email`에서 import한다.
- 테스트를 더한다.
  - `platform/email.test.ts`: `' User@Tooday.App '`가 `'user@tooday.app'`이 된다.
  - auth 스토어 계약(memory, sql 둘 다): 대소문자·앞뒤 공백만 다른 이메일로 가입하면 `EMAIL_TAKEN`이다.
  - auth 스토어 계약(memory, sql 둘 다): `' Store@Tooday.App '`로 자격 증명을 검증하면 생성한 사용자가 나온다.

위치를 `platform`으로 정한 이유: `createEmailHasher`가 platform에 있고, platform은 modules를 import할 수 없다
(README 의존 방향, dep-cruiser 규칙 `bff-platform-no-modules`). `platform/ids.ts`처럼 함수 하나짜리 모듈이다.

바뀌지 않는 것:

- `config.ts:211`과 `http-guards.ts:100`의 `trim().toLowerCase()`는 환경 변수와 Content-Type을 다룬다. 이메일 규칙이
  아니라 그대로 둔다.
- 여섯 곳의 결과 문자열은 전과 같다.

근거:

- MDN `String.prototype.trim()`: 앞뒤 공백을 없앤 새 문자열을 돌려주고 원본은 바꾸지 않는다.
  https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/trim
- MDN `String.prototype.toLowerCase()`: 소문자로 바꾼 새 문자열을 돌려주고 원본은 바꾸지 않는다.
  https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/toLowerCase
- 두 메서드 모두 입력만으로 결과가 정해지므로, 같은 식을 함수로 옮겨도 모든 호출 결과가 같다.

## 완료 기준

- [x] bff에서 이메일을 정규화하는 `trim().toLowerCase()`가 `platform/email.ts` 한 곳에만 있다
- [x] 새 테스트가 바꾸기 전 코드에서도 통과한다
- [x] `verifyCredentials`가 원문 이메일을 쓰면 새 테스트가 memory, sql에서 하나씩 실패한다
- [x] bff `tsc --noEmit`, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **Claude**: 주간 사용량이 21%라 14회차를 시작할게요. 5시간 사용량은 82%예요. 오늘 19:50에 초기화되는데, 그전에 한도에 닿으면 작업이 잠시 멈출 수 있어요.
>
> **Claude**: 14회차 아키텍처 세션이 T106, T107 설계를 시작했어요. 설계가 오면 개발 세션을 새로 띄울게요.
>
> **Claude**: 14회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T106 (bff):** 메모리 태스크 어댑터 세 곳의 "날짜 → 시작시각" 정렬 비교식을 `byDateAndStartAt` 하나로 모아요. SQL 정렬과 짝을 맞추는 규칙이 한 곳에 있게 돼요.
> - **T107 (bff):** 여섯 곳에 흩어진 이메일 정규화(공백 제거 + 소문자)를 `normalizeEmail` 하나로 모아요. 계정 조회, 중복 확인, 해시, 레이트 리밋이 같은 규칙을 쓰게 돼요.
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.

## 작업 로그

- 2026-12-11: `platform/email.ts`의 `normalizeEmail`로 여섯 곳의 이메일 정규화를 모으고 테스트 5건(단위 1, 스토어 계약 2 × 두
  구현)을 더했다. 검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트
  558개(실패 0)를 돌렸다. 새 스토어 계약 테스트는 바꾸기 전 어댑터 코드에서도 통과했다. memory·sql `verifyCredentials`가
  원문 이메일을 쓰게 바꾸면 auth 모듈 테스트 중 새 테스트 2건만 실패하는 것도 확인했다.
