# T200 — 세 시크릿을 한 규칙으로 읽고, 앞뒤 공백은 떼지 않고 거부한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/config.ts`는 시크릿 env 세 개를 서로 다른 규칙으로 읽었다.

- `BFF_JWT_SECRET`(`env.BFF_JWT_SECRET ?? ''`)·`BFF_EMAIL_HASH_SECRET`(`env.BFF_EMAIL_HASH_SECRET ?? ''`): 원문 그대로.
- `BFF_JWT_SECRET_PREVIOUS`(`nonEmpty`): 앞뒤 공백을 뗐다.

아키텍처 실측(main 58b6bdd, 61회차 아키텍처 노트 `measure/secret-rotation.ts.txt`):

| 실측 | 입력 | 결과 |
| --- | --- | --- |
| R1~R3 | 현재 키 `K\n`으로 발급한 토큰을, 회전 2단계(`PREVIOUS` = 지금의 `BFF_JWT_SECRET` 값)에서 `BFF_JWT_SECRET_PREVIOUS=K\n`으로 검증 | `PREVIOUS`가 `K`로 떼어져 검증 null(401). 대조군(`PREVIOUS`를 원문으로)은 검증됨 |
| P5·P7 | 프로덕션 `BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET` = 공백 40자 | 32바이트 검사 통과(엔트로피 0인 키로 기동) |
| P6b | 같은 `K\n`을 현재·이전 키에 | "같은 키" 거부를 피함(현재 `K\n` ≠ 이전 `K`) |
| D4·D5 | 개발 `BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET` = 공백 | 기본값 대신 공백 문자열이 키가 됨 |

읽기 규칙이 둘이라서 무중단 회전이 공백 하나로 깨지고, 공백만 있는 값이 강한 키로 통과했다.

공백이 실제로 들어오는 경로:
- Terraform `random_password`(`deploy/terraform/secrets.tf`, `special = false`)는 영숫자만 만든다. 이 경로는 영향이 없다.
- 수동 회전(`secrets.tf` "콘솔·CLI로 값을 바꾼다")에서 파일이나 `echo`로 넣으면 끝 줄바꿈이 붙는다.
  Kubernetes 공식 문서 "Managing Secrets using kubectl": "The -n flag ensures that the generated files do not have an extra newline character at the end of the text. This is important because when kubectl reads a file and encodes the content into a base64 string, the extra newline character gets encoded too."
- `docs/security/incident-response.md`가 예로 드는 `openssl rand -base64 48` 출력도 줄바꿈으로 끝난다(OpenSSL 3.0.13 실측, 64자 뒤 `\n`).

## 작업 내용

세 시크릿을 `readSecret(env, name)` 하나로 읽는다. 모든 환경에서 같은 규칙이다.

| 값 | 결과 |
| --- | --- |
| 미설정·빈 값·공백만 | 미설정(null). 판정은 기존 `nonEmpty`(`trim()` 결과가 빔)와 같다 |
| 앞뒤에 공백이 하나라도 있음(`nonEmpty(raw) !== raw`) | `ConfigError`: `<env 이름>의 앞뒤에 공백·줄바꿈이 있다. 값을 그대로 키로 쓰므로 떼고 다시 넣어야 한다.` 값은 넣지 않는다 |
| 그 외 | 원문 그대로(가운데 공백은 그대로 허용) |

- 공백 집합은 `String.prototype.trim`과 같다(ECMA-262 TrimString: WhiteSpace + LineTerminator, U+FEFF·U+00A0·U+2028·U+3000 포함). U+0085(NEL)·U+200B(ZWSP)는 포함하지 않아 원문 그대로 키가 된다. `nonEmpty`와 같은 함수로 판정하므로 "빈 값"과 "앞뒤 공백"의 집합이 어긋날 수 없다. 세 env를 읽는 곳은 `config.ts`뿐이다(다른 언어 소비자 없음).
- `loadConfig`는 `BFF_JWT_SECRET`을 한 번 읽고, 프로덕션 검사(`assertProductionConfig`)·사용(`?? DEV_JWT_SECRET`)·이전 키와의 "같은 키" 비교가 모두 그 값을 본다. `assertProductionConfig`의 누락 검사는 null 검사가 된다.
- `loadEmailHashSecret`·`readPreviousJwtSecret`도 `readSecret`을 쓴다. 나머지 검사(개발 기본값 금지, 32바이트, 같은 키)는 그대로다.
- 첫 오류 순서: `BFF_JWT_SECRET`은 `loadConfig` 첫 줄에서 읽으므로, 현재·이전 키에 같은 `K\n`을 넣으면 메시지는 `BFF_JWT_SECRET`을 말한다. 현재 키가 유효하고 이전 키에만 공백이 있으면 `BFF_JWT_SECRET_PREVIOUS`를 말한다.
- `revoke-user-sessions.ts`도 `loadConfig`를 쓰므로 같은 메시지로 실패한다.

동작 변경:

| 입력 | 전 | 후 |
| --- | --- | --- |
| `BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET` 앞뒤 공백(모든 환경) | 원문을 키로 씀 | 기동 실패 |
| `BFF_JWT_SECRET_PREVIOUS` 앞뒤 공백(모든 환경) | 뗀 값을 키로 씀 | 기동 실패 |
| 프로덕션 `BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET` 공백만 | 32바이트 이상이면 그 공백을 키로 씀 | "프로덕션에서 필수다"로 기동 실패 |
| 개발 `BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET` 공백만 | 공백 문자열이 키 | 개발 기본값 |
| 가운데 공백, 공백 없는 값 | 원문 | 바뀌지 않음 |

거부의 영향: 앞뒤 공백이 있는 값으로 배포하면 새 Pod가 `ConfigError`로 뜨지 못한다. bff Deployment는 `maxUnavailable: 0`(`deploy/k8s/base/bff.yaml`)이라 옛 Pod가 계속 서비스하고, 운영자가 값을 고친다. 프로덕션 트래픽이 아직 없어 이 규칙으로 깨질 기존 값이 없다.

문서: `docs/security/incident-response.md` 1.1 계획된 회전 1단계와 `docs/operations/deployment.md` "JWT 서명 키 회전" 절에 같은 한 문장을 넣는다(세 env, 앞뒤, 모든 환경, 가운데 공백 허용, 공백만은 미설정, 끝 줄바꿈 주의). 회전 절차 자체는 고치지 않는다.
두 문서의 회전 절차는 서로 다르다. deployment.md는 새 키를 `PREVIOUS`에 먼저 넣는 3단계이고, incident-response.md는 `PREVIOUS`에 옛 키를 넣고 현재 키를 새 키로 바꾸는 방식이다. 두 절차 모두 이 규칙을 똑같이 받는다. 차이를 맞추는 일은 범위 밖이다(다음 후보).

기각한 대안:
- 앞뒤 공백을 떼고 읽기 — HMAC 키는 바이트열 그대로다(RFC 2104 키는 임의 바이트, `hono/jwt` sign·verify와 `Bun.CryptoHasher('sha256', secret)`가 문자열을 그대로 키로 쓴다). 떼면 이미 원문으로 쓰던 배포에서 키가 조용히 바뀐다.
  - 발급된 액세스 토큰이 배포 순간 전부 401이 된다(롤링 중엔 Pod마다 키가 달라 401이 반복된다).
  - 이메일 해시가 바뀐다. 로그인 이메일 레이트 리밋 키가 새 창으로 리셋되고, incident-response.md의 "서버 시크릿으로 같은 HMAC(`createEmailHasher`)을 계산해 `emailHash`로 검색" 절차가 변경 이전 로그에서 맞지 않게 된다.
  - 거부는 조용한 변경이 없다.
- 프로덕션에서만 거부 — 개발과 프로덕션이 다른 키를 쓰게 되어 "한 번 읽고 한 규칙"(T198)과 어긋난다.

## 완료 기준

- [x] 새 `apps/bff/src/platform/config-secrets.test.ts`
  - 세 env × 앞뒤 공백 8가지(앞 SP, 뒤 LF, 뒤 CRLF, 앞 TAB, 뒤 NBSP, 앞 U+FEFF, 뒤 U+2028, 뒤 U+3000) × (개발, 프로덕션) → `ConfigError`, 메시지가 그 env 이름으로 시작하고 키 본문은 없음.
  - 현재 키는 유효하고 이전 키에만 `\n` → `BFF_JWT_SECRET_PREVIOUS`로 시작하는 메시지.
  - 같은 `K\n`을 현재·이전 키에(개발, 프로덕션) → 거부.
  - 빈 값 4가지(`''`, `' '`, `'\n'`, 공백 40자): 프로덕션 JWT·이메일은 "프로덕션에서 필수다" 정확한 메시지, 개발은 기본값, 이전 키는 두 환경 모두 null.
  - 가운데 공백(SP·TAB·U+3000)이 있는 키 → 세 env, 두 환경 모두 원문 그대로.
  - 앞뒤 NEL(U+0085)·ZWSP(U+200B) → 세 env, 두 환경 모두 원문 그대로(공백 집합에 없는 문자).
  - 개발, 현재 키 공백만 + 이전 키 = 개발 기본값 → "같은 키" 거부(검사가 한 번 읽은 현재 키를 비교에 쓰는지).
  - 회전 연속성: 같은 값을 현재 키로 읽은 값과 이전 키로 읽은 값이 같고, 그 키로 서명한 토큰을 회전 2단계 설정(`createAccessTokenService`)이 검증한다.
- [x] `config.test.ts` "앞뒤 공백은 떼고 읽는다"에서 `BFF_JWT_SECRET_PREVIOUS` 줄만 뺀다. 빈 값 `BFF_JWT_SECRET_PREVIOUS` → null은 그대로 둔다. `jwt-rotation-config.test.ts`·`config-email-hash.test.ts`는 바꾸지 않고 통과한다.
- [x] 변이 16개(M1~M12, M6b, N1, N3, N3b)가 모두 1개 이상 실패한다.
- [x] `scripts/ci/bff-test-no-skip.sh`, typecheck, biome check, lint:deps 통과.

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(61회차 PR 1). 개발 설계 동의. 세 env를 읽는 곳이 `config.ts`뿐인 것을 확인했다(나머지는 테스트, `secrets.tf`, `.env.example` 주석). 아키텍처 요청으로 이전 키에만 공백이 있는 경우를 따로 고정했다.
- 2026-12-16: 구현. 로컬 PostgreSQL 16·redis-server로 `scripts/ci/bff-test-no-skip.sh` 942 pass / 0 skip / 0 fail. typecheck·biome check·lint:deps 통과.
- 2026-12-16: 변이 16개 모두 실패(실패 수는 리뷰 반영 뒤 다시 돌린 값이다. N1·N3·N3b는 리뷰가 찾은 변이다. 스크립트는 저장소 밖, `src/platform`의 config·jwt-rotation·quota·resource·runtime 테스트 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | M1 현재 키를 원문으로 | 24 | 공백 40자 → 개발 기본값 |
  | M2 현재 키를 떼기로 | 17 | 개발 `BFF_JWT_SECRET` 뒤 CRLF |
  | M3 이메일을 원문으로 | 22 | 공백 40자 → 개발 기본값 |
  | M4 이메일을 떼기로 | 16 | 개발 `BFF_EMAIL_HASH_SECRET` 뒤 CRLF |
  | M5 이전 키를 떼기로(main) | 17 | 개발 `BFF_JWT_SECRET_PREVIOUS` 뒤 CRLF |
  | M6 프로덕션에서만 거부(개발은 뗌) | 25 | 개발 `BFF_EMAIL_HASH_SECRET` 뒤 CRLF |
  | M6b 프로덕션에서만 거부(개발은 원문) | 25 | 개발 `BFF_EMAIL_HASH_SECRET` 뒤 CRLF |
  | M7 뒤쪽만 거부(`trimEnd`) | 18 | 개발 `BFF_EMAIL_HASH_SECRET` 앞 BOM |
  | M8 ASCII 공백만 거부 | 24 | 개발 `BFF_EMAIL_HASH_SECRET` 뒤 NBSP |
  | M9 공백만 있는 값도 거부 | 17 | `"   "`는 미설정으로 보고 기본값을 쓴다 |
  | M10 메시지에 값 포함 | 48 | 개발 `BFF_EMAIL_HASH_SECRET` 뒤 CRLF |
  | M11 JWT 검사가 원문을 봄 | 3 | 공백 40자 → 프로덕션 `BFF_JWT_SECRET` 필수 |
  | M12 이메일 검사가 원문을 봄 | 3 | 공백 40자 → 프로덕션 `BFF_EMAIL_HASH_SECRET` 필수 |
  | N1 같은 키 비교에 원문 현재 키를 넘김 | 1 | 현재 키가 공백만이면 기본값과 비교해 "같은 키"를 거부 |
  | N3 앞뒤 NEL(U+0085)도 거부 | 12 | NEL은 원문 그대로 읽는다 |
  | N3b 앞뒤 ZWSP(U+200B)도 거부 | 12 | ZWSP는 원문 그대로 읽는다 |

  M11·M12에서는 검사만 원문(공백 40자)을 보고 통과한다. 그런데 쓰는 값은 null이라 프로덕션이 개발 기본 키로 뜬다. "검사 값 ≠ 사용 값"이 다시 생기면 이 두 줄이 잡는다.
- 2026-12-16: 아키텍처 대조 반영. 운영 문서 두 곳의 `openssl rand` 문장을 `-base64`·`-hex` 출력으로 좁혔다(옵션 없는 바이너리 출력은 줄바꿈을 붙이지 않는다, OpenSSL 3.0.13 실측). 테스트의 보이지 않는 공백 문자를 `\u` 이스케이프로 바꿨다(값은 같다). "같은 키" 테스트는 메시지가 `BFF_JWT_SECRET의`로 시작하는지 본다.
- 2026-12-16: 리뷰 반영. "같은 키" 비교가 한 번 읽은 현재 키를 쓰는지 고정하는 테스트(개발, 현재 키 공백만 + 이전 키 = 개발 기본값)와, 공백 집합 밖 문자(NEL·ZWSP)는 원문 그대로 읽는 테스트를 더했다. config.ts는 바꾸지 않았다.
