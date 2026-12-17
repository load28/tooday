# T202 — NODE_ENV를 한 곳에서 정확한 값으로 읽고, 규칙 밖 값이면 기동하지 않는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

BFF가 `NODE_ENV`를 읽는 곳이 6곳이었고, 모두 원문을 직접 비교했다(main 06952d9).

| 위치 | 비교 | 쓰임 |
| --- | --- | --- |
| `apps/bff/src/platform/config.ts:142` `loadDatabaseUrl` | `=== 'production'` | 프로덕션 DATABASE_URL 필수 |
| `config.ts:149` `loadLogFormat` | `=== 'production'` | 로그 형식 기본값(json) |
| `config.ts:448` `loadConfig` | `=== 'production'` | 시크릿 필수·길이, https origin, 프록시 홉, Redis 필수, `__Host-` 쿠키, HSTS |
| `config.ts:479` `loadConfig` | `!== 'test'` | 요청 로그 |
| `apps/bff/src/platform/runtime-config.ts:46` | `=== 'production'` | drain 5초, 부팅 마이그레이션 끔 |
| `apps/bff/src/trpc/error-formatter.ts:8` `isProductionEnv` | `=== 'production'` | 500 메시지·스택 숨김, tRPC `isDev`(`init.ts`가 import 때 평가) |

`NODE_ENV="production\n"`처럼 앞뒤에 공백이 붙거나 대소문자가 다르면 6곳 모두 "프로덕션 아님"으로 읽어 프로덕션 검사를 전부 건너뛴다.
62회차 아키텍처 실측(main 06952d9, `env -i NODE_ENV=$'production\n'`): `bun src/index.ts`와 `bun src/migrate.ts`가 pretty 로그로 개발 DB 주소(`127.0.0.1:5432`)에 붙으려 했다.

라이브러리·런타임도 같은 값을 원문 그대로 비교한다.

- Bun 1.4.4 `Bun.serve`의 `development` 기본값: `NODE_ENV`가 정확히 `production`이 아니면 켜진다. 실측에서 `"production\n"`·`" production"`이면 fetch 예외가 개발 오류 페이지(HTML 약 50KB, 예외 메시지 포함)로 나갔고, `"production"`이면 `text/plain` 21바이트에 메시지가 없었다.
- tRPC 11.36.1 `src/unstable-core-do-not-import/rootConfig.ts`: `isDevDefault`는 `process.env['NODE_ENV'] !== 'production'`. 우리는 `init.ts`에서 `isDev`를 명시한다.

저장소의 값은 정확하다(`apps/bff/Dockerfile` `ENV NODE_ENV=production`, production overlay `NODE_ENV=production`, local overlay `NODE_ENV=development`). 규칙 밖 값은 수동 덮어쓰기나 오타로 들어온다.

## 작업 내용

`NODE_ENV`를 읽는 곳을 새 파일 `apps/bff/src/platform/node-env.ts` 하나로 모으고, 허용 값과 정확히 같을 때만 받는다.

| 값 | `readNodeEnv` | `loadNodeEnv` | `isProductionLike` |
| --- | --- | --- | --- |
| 미설정 | `development` | `development` | false |
| 정확히 `production`·`development`·`test` | 그 값 | 그 값 | `production`만 true |
| 그 밖(`''`, 공백만, 앞뒤 공백·줄바꿈·NBSP·U+3000·BOM, 앞의 폭 0 공백(U+200B), 전각 문자가 섞인 값, `Production`, `prod`, `staging` 등) | null | `ConfigError` | true |

- `ConfigError` 메시지(`NODE_ENV_INVALID`)는 env 이름과 허용 값만 말하고 받은 값은 넣지 않는다(기존 관례).
- 설정 로더(`loadDatabaseUrl`·`loadConfig`·`loadRuntimeConfig`)는 던지는 `loadNodeEnv`를 쓴다.
  - `loadDatabaseUrl`은 함수 첫 줄에서 검사한다. 원래 비교는 `DATABASE_URL`이 있으면 돌려주는 조기 반환 뒤에 있었다. 그 자리만 바꾸면 운영(DATABASE_URL 있음)의 마이그레이션 Job은 규칙 밖 값으로도 돈다.
  - `loadConfig`는 한 번 읽은 `nodeEnv`로 `isProduction`과 `logRequests`(`nodeEnv !== 'test'`)를 정한다.
- 처리기(`exitOnFatalError`)보다 먼저 도는 두 곳은 던지지 않는 `isProductionLike`를 쓰고, 규칙 밖 값을 프로덕션으로 본다(JSON 로그, 500 메시지 숨김).
  - `loadLogFormat`: "로거를 만드는 일은 던지지 않는다"(T197).
  - `error-formatter.ts` `isProductionEnv`: `init.ts`가 `index.ts`의 import 단계에서 평가한다.
  - 규칙 밖 값이면 곧 설정 로더가 기동을 멈추므로, 이 판단으로 요청을 받는 일은 없다. 영향은 그 `process_fatal_error` 한 줄의 형식뿐이다.
- `ConfigError`는 새 파일 `platform/config-error.ts`로 옮기고 `config.ts`가 다시 export한다(기존 import는 그대로). `node-env.ts`가 `config.ts`를 import하면 `config.ts`와 서로를 import하게 되고, `error-formatter.ts`가 `config.ts` 전체를 끌어오게 되기 때문이다.
- 진입점 순서는 그대로다. 세 진입점 모두 처리기를 붙인 뒤 설정 로더가 검사한다: `index.ts`(`loadConfig`), `revoke-user-sessions.ts`(`loadConfig`), `migrate.ts`(`loadDatabaseUrl`). 그래서 규칙 밖 값이면 세 곳 모두 JSON `process_fatal_error` 한 줄 + exit 1이고, `Bun.serve`는 `loadConfig` 뒤라 열리지 않는다.
- 구조 고정: `apps/bff/src`의 `.ts` 파일 중 `*.test.ts`와 `node-env.ts`를 뺀 파일에 `\bNODE_ENV\b` 단어가 없음을 테스트로 확인한다. 속성 접근·대괄호·구조분해·`Bun.env.NODE_ENV`를 한 패턴으로 잡는다. 기존 주석 2곳(`config.ts` `BffConfig.isProduction`, `error-formatter.ts`)은 node-env 규칙을 가리키도록 고쳤다.

동작 변경:

| 입력 | 전 | 후 |
| --- | --- | --- |
| 규칙 밖 `NODE_ENV`(모든 진입점) | 개발로 기동(프로덕션 검사 건너뜀, 개발 DB 주소, pretty 로그, Bun 개발 오류 페이지) | JSON `process_fatal_error` 한 줄, exit 1 |
| 미설정, 정확한 세 값 | — | 바뀌지 않음 |

범위 밖:
- 웹 앱. 웹은 빌드 시점 `import.meta.env.PROD`를 쓰고, 런타임에 `NODE_ENV`를 읽는 소비자(nitro·SSR)는 따로 훑어야 한다(다음 후보).
- `BFF_LOG_FORMAT` 규칙 밖 값. 지금은 조용히 기본값으로 떨어진다(`config.test.ts` `'yaml'` 행). 표시 형식 문제이고 검사 지점을 처리기 뒤에 따로 두는 설계가 필요하다(다음 후보).

기각한 대안:
- 앞뒤 공백을 떼거나 대소문자를 맞춰 읽기: 우리 코드만 고쳐 읽고 `Bun.serve`는 원문을 비교하므로 "우리는 프로덕션, Bun은 개발"인 상태가 생긴다(실측). `process.env`를 고쳐 쓰면 맞출 수 있지만 import 순서에 기대는 숨은 부작용이다.
- `''`를 미설정으로 받기: 모든 소비자에게 "프로덕션 아님"이라 의미는 정해지지만, Dockerfile이 `production`을 넣으므로 `''`는 덮어쓰기 실수다.

## 완료 기준

- [x] 새 `apps/bff/src/platform/node-env.test.ts`
  - 미설정(`{}`, `undefined`)·세 값 → 그 값. 거부 16가지(`''`, 공백만, 앞뒤 공백·LF·TAB·NBSP·U+3000·BOM, 앞 U+200B, 전각 `p`(U+FF50)로 시작, `Production`·`PRODUCTION`·`Development`, `prod`, `staging`) → `readNodeEnv` null, `loadNodeEnv`는 `NODE_ENV_INVALID` 메시지의 `ConfigError`. 보이지 않는 문자는 `\u` 이스케이프로 쓴다.
  - `staging`으로 메시지가 `NODE_ENV`로 시작하고 받은 값을 담지 않음.
  - `isProductionLike`: `production`·거부 16가지 → true, `development`·`test`·미설정 → false.
  - 구조: 훑는 범위에 `node-env.ts`가 있고 그 파일에서는 패턴이 맞음(빈 훑기 방지), 나머지 비테스트 파일에는 단어가 없음.
- [x] `config.test.ts`: `loadConfig` 규칙 밖 값(프로덕션 설정 위 `production\n`, 개발 `Production`) 거부, `loadDatabaseUrl`은 `DATABASE_URL`이 없을 때와 있을 때 모두 거부, `loadLogFormat` 규칙 밖 3값 → json(던지지 않음), `logRequests` test→false·development·미설정·production→true.
- [x] `runtime-config.test.ts`: 규칙 밖 2값 거부. `error-formatter.test.ts`: `isProductionEnv` 표 7행, 규칙 밖 값이면 500 메시지·스택 숨김.
- [x] 진입점: `index.test.ts`·`revoke-user-sessions.test.ts`·`migrate.test.ts`(`DATABASE_URL` 없음·있음 2행)에 `NODE_ENV="production\n"`, `BFF_LOG_FORMAT` 없음 → JSON `process_fatal_error` 한 줄, `field_message`가 `NODE_ENV_INVALID`, exit 1. 폐기 도구 헬퍼는 `BFF_LOG_FORMAT`을 지울 수 있게 덮어쓰기 값에 `undefined`를 받는다(Bun.spawn은 `undefined` 값을 넘기지 않는다, Bun 1.4.4 실측).
- [x] 바꾸지 않을 쪽: 기존 표(`loadLogFormat` 12행, runtime 프로덕션·개발, error-formatter, 개발 기본값 행들)가 그대로 통과한다.
- [x] 변이 12개가 모두 1개 이상 실패한다.
- [x] `scripts/ci/bff-test-no-skip.sh`, typecheck, biome check, lint:deps 통과.
- [x] `docs/operations/deployment.md` "필수 운영 설정" 표에 `NODE_ENV=production` 행.

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(62회차 PR 1). 개발 검토에서 두 빈칸을 찾아 아키텍처가 수용했다: `ConfigError`를 옮겨 서로 import하는 것을 없앰, `loadDatabaseUrl` 조기 반환 앞에서 검사. 구조 테스트는 아키텍처 권고대로 속성 접근 패턴이 아니라 단어 단위로 바꿨다.
- 2026-12-16: 구현. 로컬 PostgreSQL 16·redis-server로 `scripts/ci/bff-test-no-skip.sh` 1036 pass / 0 skip / 0 fail(T203이 머지된 main 8491452 위). typecheck·biome check·lint:deps 통과.
- 2026-12-16: 변이 12개 모두 실패(스크립트는 저장소 밖, `src/platform` 전체와 error-formatter·세 진입점 테스트 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | N1 `readNodeEnv`가 `trim()` 후 비교 | 15 | `"production\n"`는 고쳐 읽지 않고 거부한다, 세 진입점 |
  | N2 `loadConfig`만 옛 비교 | 1 | 구조 테스트 |
  | N3 runtime-config만 옛 비교 | 2 | runtime 규칙 밖 거부, 구조 테스트 |
  | N4 `loadDatabaseUrl`만 옛 비교 | 4 | DATABASE_URL이 있어도 먼저 검사, migrate 진입점 2행, 구조 테스트 |
  | N4b 검사를 조기 반환 뒤로 | 2 | DATABASE_URL이 있어도 먼저 검사, migrate 진입점(DATABASE_URL 있음) |
  | N5 error-formatter만 옛 비교 | 5 | `isProductionEnv` 규칙 밖 3행, 500 숨김, 구조 테스트 |
  | N6 미설정도 거부 | 54 | `{}` → development, 기존 개발 기본값 행들 |
  | N7 `''`를 development로 | 2 | `""`는 거부, 규칙 밖 `""` → true |
  | N8 규칙 밖을 프로덕션 아님으로 | 25 | 세 진입점 JSON 한 줄, `isProductionLike` 규칙 밖 행 |
  | N9 `loadLogFormat`이 던짐 | 7 | 세 진입점(원문 여러 줄), `loadLogFormat` 규칙 밖 → json |
  | N10 메시지에 받은 값 포함 | 21 | 거부 표, 세 진입점 |
  | N11 `logRequests`를 `!isProduction`으로 | 2 | logRequests test→false, production→true |

  N2가 구조 테스트 하나로만 잡히는 이유: `loadConfig`는 `loadDatabaseUrl`을 부르고, 그 함수가 첫 줄에서 규칙 밖 값을 거부한다. 그래서 `loadConfig`의 비교만 옛 것으로 돌려도 규칙 밖 값은 여전히 거부된다. 달라지는 것은 다른 설정도 함께 잘못됐을 때 어느 오류가 먼저 보고되는지뿐이다. `loadConfig`는 `loadDatabaseUrl`보다 먼저 `BFF_JWT_SECRET`을 읽으므로, 리뷰 실측 `{NODE_ENV: 'production\n', BFF_JWT_SECRET: ' ' + 'q' × 32}`에서 이 PR은 NODE_ENV 메시지를, N2는 `BFF_JWT_SECRET`의 앞뒤 공백 메시지를 낸다. 옛 비교가 다시 생겼다는 사실은 구조 테스트가 잡는다.
- 2026-12-16: 리뷰 반영. 리뷰 변이 R1(`normalize('NFKC')` 후 비교)·R2(폭 0 문자 제거)가 살아남아, 거부 목록에 앞 U+200B와 전각 `p`(U+FF50)로 시작하는 값을 더했다. 둘 다 `trim`·`\p{White_Space}` 밖이라 기존 행으로는 잡히지 않았다. N2 설명을 실제 범위(먼저 보고되는 오류만 달라짐)로 고쳤다. 코드는 바꾸지 않았다.
