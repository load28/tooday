# T205 — BFF_LOG_FORMAT을 한 곳에서 정확한 값으로 읽고, 규칙 밖 값이면 기동하지 않는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-18

## 배경

`BFF_LOG_FORMAT`은 `apps/bff/src/platform/config.ts:152` `loadLogFormat`이 읽었다(main f8ec5be).
정확히 `json`·`pretty`면 그 값, 그 밖(빈 값, `JSON`, `json\n`, `yaml`)은 조용히 기본값(`isProductionLike`면 json, 아니면 pretty)으로 떨어졌다.
`config.test.ts` "loadLogFormat (T197)" 표가 이 동작(`'yaml'` → pretty, `'JSON'` → pretty)을 고정하고 있었다.

- 개발·로컬에서 `BFF_LOG_FORMAT=JSON` 오타면 pretty로 나가 수집기의 JSON 파싱이 깨지고 아무 오류도 없다.
- 운영에서 `pretty `(끝 공백)처럼 의도한 값이 조용히 json으로 바뀐다.
- `docs/security/incident-response.md:92`는 "프로덕션은 JSON(`BFF_LOG_FORMAT=json`)"을 전제로 보안 이벤트를 찾는다.

세 진입점(`index.ts:27`, `migrate.ts:11`, `revoke-user-sessions.ts:16`)은 `createLogger(loadLogFormat())` → `exitOnFatalError` 두 줄을 각각 복제했다.
T197 불변식상 로거를 만드는 일은 던지지 않아야 하므로(처리기보다 먼저 돎), 규칙 밖 값을 거부하려면 처리기 뒤에 검사 지점이 따로 있어야 한다.
`migrate.ts`는 `loadConfig`를 부르지 않으므로, `loadConfig`만으로 검사하면 마이그레이션 Job에서 검사가 빠진다.

## 작업 내용

`BFF_LOG_FORMAT`을 읽는 곳을 새 파일 `apps/bff/src/platform/log-format.ts` 하나로 모으고, 허용 값과 정확히 같을 때만 받는다(T202 `node-env.ts`와 같은 모양).

| 값 | `readLogFormat`(던지지 않음, 로거 생성용) | `loadLogFormat`(던짐) |
| --- | --- | --- |
| 미설정 | `isProductionLike`면 `json`, 아니면 `pretty`(전과 같음) | 같음 |
| 정확히 `json`·`pretty` | 그 값 | 그 값 |
| 그 밖(`''`, 공백만, 앞뒤 공백·LF·TAB·NBSP·BOM, 앞의 폭 0 공백(U+200B), 전각 `ｊｓｏｎ`(NFKC로 `json`), `JSON`, `Pretty`, `yaml`) | null | `ConfigError` |

- `ConfigError` 메시지(`LOG_FORMAT_INVALID`)는 env 이름과 허용 값만 말하고 받은 값은 넣지 않는다(기존 관례).
- 고쳐 읽지 않는 이유는 T200·T202와 같다. 정규화하면 "설정한 값"과 "쓰이는 값"이 갈라진다.
- 새 파일 `apps/bff/src/platform/process-start.ts`의 `startProcessLogger(env = process.env)`가 진입점 시작 순서를 한 함수로 둔다.
  1. `createLogger(readLogFormat(env) ?? 'json')` — 던지지 않는다. 규칙 밖이면 json(T202 `isProductionLike`와 같은 판단, 곧 기동이 멈추므로 영향은 fatal 한 줄의 형식뿐).
  2. `exitOnFatalError({ logger, exit })`
  3. `loadLogFormat(env)` — 규칙 밖이면 던지고, 2의 처리기가 JSON `process_fatal_error` 한 줄을 남기고 1로 끝낸다.
  4. 로거를 돌려준다.
- 세 진입점의 두 줄을 `const logger = startProcessLogger();` 한 줄로 바꿨다. 순서와 검사가 진입점 수와 무관하게 한 곳에 있다.
- `loadConfig`는 던지는 `loadLogFormat`을 쓴다. `BffConfig.logFormat`도 같은 규칙이다(`app.ts:61`이 logger 없을 때 씀).
- `config.ts`는 `loadLogFormat`을 다시 export하지 않는다. import하던 곳(세 진입점, `config.test.ts`)은 `log-format.ts`를 직접 쓴다.
- 구조 고정: `apps/bff/src`의 `.ts` 파일 중 `*.test.ts`와 `log-format.ts`를 뺀 파일에 `\bBFF_LOG_FORMAT\b` 단어가 없음을 테스트로 확인한다(T202와 같은 방식, 빈 훑기 방지 행 포함).

동작 변경:

| 입력 | 전 | 후 |
| --- | --- | --- |
| 규칙 밖 `BFF_LOG_FORMAT`(세 진입점) | 조용히 기본값으로 기동 | JSON `process_fatal_error` 한 줄, exit 1 |
| 규칙 밖 `BFF_LOG_FORMAT`(`loadConfig` 직접 호출) | 기본값 | `ConfigError` |
| 미설정, 정확한 두 값 | — | 바뀌지 않음 |

저장소의 값은 규칙 안이다(`apps/bff/.env.example` `pretty`, production·local overlay `json`).

기각한 대안:
- 각 진입점에 `loadLogFormat()` 한 줄 추가: 같은 순서를 세 번 복제하고, 새 진입점에서 빠지기 쉽다.
- `loadDatabaseUrl` 안에서 검사: DB 주소 읽기와 무관한 책임이다.
- `loadConfig`만으로 검사: `migrate.ts`가 빠진다.

## 완료 기준

- [x] 새 `apps/bff/src/platform/log-format.test.ts`
  - 미설정 × NODE_ENV(미설정·development·test → pretty, production·규칙 밖 `production\n` → json), `json`·`pretty` × (개발, 프로덕션) → 그 값. `readLogFormat`·`loadLogFormat` 둘 다.
  - 거부 13가지 × NODE_ENV(development, production) → `readLogFormat` null, `loadLogFormat`은 `LOG_FORMAT_INVALID` 메시지의 `ConfigError`. 보이지 않는 문자는 `\u` 이스케이프로 쓴다.
  - `yaml`으로 메시지가 `BFF_LOG_FORMAT`으로 시작하고 받은 값을 담지 않음.
  - 구조: 훑는 범위에 `log-format.ts`가 있고 그 파일에서는 패턴이 맞음, 나머지 비테스트 파일에는 단어가 없음.
- [x] `config.test.ts` "loadLogFormat (T197·T205)": 받는 7행은 그대로, 규칙 밖 5행(`''`·`yaml` × 개발·프로덕션, `JSON`)은 `loadLogFormat`과 `loadConfig` 모두 `LOG_FORMAT_INVALID`. T202의 "던지지 않고 규칙 밖 NODE_ENV를 json으로" 행은 로거용 `readLogFormat`으로 옮겼다.
- [x] 진입점: `index.test.ts`·`revoke-user-sessions.test.ts`에 `BFF_LOG_FORMAT=JSON`(NODE_ENV test), `migrate.test.ts`에 같은 행과 운영 실제 입력 행(`NODE_ENV=production`, `DATABASE_URL` 있음(127.0.0.1:1), `BFF_LOG_FORMAT="json\n"`) → JSON `process_fatal_error` 한 줄, `field_message`가 `LOG_FORMAT_INVALID`(ECONNREFUSED 아님), exit 1.
  index 헬퍼는 env를 새로 만들고, 폐기 도구 헬퍼는 `BFF_LOG_FORMAT: 'json'`을 명시하며, migrate 헬퍼는 상속 env에서 이미 뺀다.
- [x] 바꾸지 않을 쪽: 미설정 기본값 행, 명시 `pretty`가 프로덕션 기본보다 앞섬(`migrate.test.ts` 기존 행), 정상 `json`의 기존 진입점 행이 그대로 통과한다.
- [x] 변이 13개가 모두 1개 이상 실패한다.
- [x] `scripts/ci/bff-test-no-skip.sh`, typecheck, biome check, lint:deps 통과.
- [x] `docs/operations/deployment.md` "필수 운영 설정" 표에 `BFF_LOG_FORMAT=json` 행.

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-18: 아키텍처 설계(63회차 PR 2). 개발 검토에서 이견 없음.
- 2026-12-18: 구현. 로컬 PostgreSQL 16·redis-server로 `scripts/ci/bff-test-no-skip.sh` 1064 pass / 0 skip / 0 fail(main f8ec5be 위). typecheck·biome check·lint:deps 통과.
- 2026-12-18: 변이 13개 모두 실패(스크립트는 저장소 밖, `log-format`·`config`·`node-env` 단위 테스트와 세 진입점 테스트 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | L1 `readLogFormat`이 `trim()` 후 비교 | 7 | `"json\n"`·`" json"`·`"json "` 거부, migrate 운영 입력 행 |
  | L2 대소문자 무시 | 6 | `"JSON"`·`"Pretty"` 거부, 세 진입점 |
  | L3 `''`를 미설정으로 | 3 | `""` 거부, `loadConfig` `''` 2행 |
  | L4 NFKC 정규화 후 비교 | 1 | 전각 `ｊｓｏｎ` 거부 |
  | L5 폭 0 문자 제거 후 비교 | 2 | 앞 BOM·U+200B 거부 |
  | L6 migrate만 옛 두 줄(검사 없음) | 2 | migrate 진입점 2행 |
  | L7 검사를 처리기 앞으로 | 4 | 세 진입점(원문 스택, JSON 아님) |
  | L8 로거 생성에 던지는 `loadLogFormat` | 4 | 세 진입점 |
  | L9 규칙 밖이면 pretty 로거 | 4 | 세 진입점(JSON 파싱 실패) |
  | L10 메시지에 받은 값 포함 | 23 | 거부 표, `yaml` 미포함, 세 진입점 |
  | L11 `loadConfig`가 던지지 않는 `readLogFormat` | 5 | `loadConfig` 규칙 밖 5행 |
  | L12 미설정 기본값을 항상 pretty | 12 | production 기본 json 행, 기존 진입점 프로덕션 기본 JSON 행 |
  | L13 `config.ts`에 옛 읽기 남김 | 1 | 구조 테스트 |

  L6은 구조 테스트를 통과한다. migrate에 `BFF_LOG_FORMAT` 단어가 다시 생기지 않기 때문이다. migrate 진입점 행이 잡는다.
  L11은 세 진입점 행을 통과한다. `startProcessLogger`가 `loadConfig`보다 먼저 거부하기 때문이다. `loadConfig` 단위 행이 필요한 이유다.
