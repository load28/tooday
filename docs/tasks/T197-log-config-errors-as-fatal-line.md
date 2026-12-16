# T197 — 기동 설정 오류도 process_fatal_error 한 줄로 끝낸다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

T194는 진입점 세 곳(`apps/bff/src/index.ts`·`migrate.ts`·`revoke-user-sessions.ts`)에서 로거를 만든 뒤 처리되지 않은 예외·거절을
`process_fatal_error` 한 줄로 바꿨다. 그런데 index.ts와 revoke-user-sessions.ts는 로그 형식을 `loadConfig()` 결과(`config.logFormat`)에서
얻으므로 `loadConfig`·`loadRuntimeConfig`를 로거보다 먼저 부른다. 이 둘이 던지는 `ConfigError`는 처리기가 붙기 전이라 Bun 기본 출력으로 끝났다.

실측(Bun 1.4.5, 59회차 아키텍처 노트): `NODE_ENV=production`, DATABASE_URL 없음으로 `bun src/index.ts` → 소스 줄이 섞인 원문 13줄, exit 1.

같은 뿌리의 어긋남: migrate.ts는 로그 형식을 `process.env.NODE_ENV === 'production' ? 'json' : 'pretty'`로 따로 정해 `BFF_LOG_FORMAT`을 무시했다.
`loadConfig`의 규칙(`BFF_LOG_FORMAT`이 json|pretty면 그 값, 아니면 production이면 json, 아니면 pretty)과 다르다.

## 작업 내용

- `apps/bff/src/platform/config.ts`: `loadLogFormat(env = process.env): LogFormat`를 `loadDatabaseUrl` 옆에 둔다. 위 규칙 그대로이고 던지지 않는다.
  `loadConfig`의 `logFormat`은 `loadLogFormat(env)`를 쓴다(`BffConfig.logFormat`은 app.ts 기본 로거가 쓰므로 유지).
- 진입점 세 곳의 순서를 로거(`createLogger(loadLogFormat())`) → `exitOnFatalError` → 설정 읽기로 맞춘다.
  - index.ts: 로거 → 처리기 → `loadConfig` → `loadRuntimeConfig`.
  - revoke-user-sessions.ts: 로거 → 처리기 → `loadConfig`.
  - migrate.ts: 로거 생성만 `loadLogFormat()`으로 바꾼다(설정 읽기 `loadDatabaseUrl`은 이미 처리기 뒤).
- 운영 문서: `docs/operations/deployment.md` "경보 권장"의 `process_fatal_error` 설명에서 "로거를 만들기 전의 설정 오류는 이 줄 없이 끝난다"를
  기동 설정 오류도 이 줄로 끝난다로 고친다. migrate의 `loadDatabaseUrl`은 T194부터 처리기 뒤였고,
  T197로 바뀌는 것은 index·revoke의 `loadConfig`와 index의 `loadRuntimeConfig`다.

범위: 로거를 만드는 일(형식 결정)은 던지지 않으므로, 이 PR부터 index·revoke의 설정 읽기 오류도 한 줄이 된다. 진입점이 로거를 만들기 전에 실패하는 경우
(Bun이 모듈을 읽다 실패하는 import 해석·문법 오류 등)는 처리기가 붙기 전이다. 이 경우는 실측하지 않았으므로 문서에 동작을 단정하지 않는다.

보안: `ConfigError` 메시지 중 값이 들어가는 곳은 runtime-config.ts `readNumber`의 `${name}는 ${min} 이상의 숫자여야 한다: ${raw}`뿐이다.
`BFF_*` 숫자 설정이라 비밀이 아니다. 나머지 메시지는 변수 이름만 담는다(config.ts·runtime-config.ts 읽어서 확인).

내부 동작 변경: migrate가 `BFF_LOG_FORMAT`을 따른다. production overlay는 `BFF_LOG_FORMAT=json`이라(`deploy/k8s/overlays/production/kustomization.yaml`)
운영 출력은 그대로다.
로컬 kind 클러스터는 바뀐다. local overlay가 `NODE_ENV=development`, `BFF_LOG_FORMAT=json`이라(`deploy/k8s/overlays/local/kustomization.yaml`)
마이그레이션 Job 출력이 pretty에서 JSON이 된다. `scripts/local-cluster.sh`가 출력하는 이 Job 로그 마지막 줄도 JSON 한 줄이 된다(리뷰가 main·PR 실행으로 확인).

| 진입점 | 경우 | 전 | 후 |
| --- | --- | --- | --- |
| index | 프로덕션, DATABASE_URL 없음(`loadConfig`) | 원문 여러 줄, exit 1 | 한 줄 origin `unhandledRejection`, exit 1 |
| index | `BFF_IDLE_TIMEOUT_SECONDS=999`(`loadRuntimeConfig`) | 원문 여러 줄, exit 1 | 한 줄, exit 1 |
| revoke | 프로덕션, DATABASE_URL 없음(`loadConfig`) | 원문 여러 줄, exit 1 | 한 줄, exit 1 |
| migrate | `NODE_ENV=production BFF_LOG_FORMAT=pretty` | JSON | pretty |
| migrate | 로컬 kind 클러스터(`NODE_ENV=development BFF_LOG_FORMAT=json`) | pretty | JSON |
| 세 곳 | 로거를 만든 뒤 처리되지 않은 오류 | 한 줄(T194) | 바뀌지 않음 |
| index·revoke | `BffConfig.logFormat` 규칙 | 위 규칙 | 바뀌지 않음(같은 함수) |

기각한 대안:
- 진입점마다 `loadConfig`를 try/catch로 감싸 로그를 남기기 — 진입점마다 예외 경로가 하나씩 생기고, 처리기와 같은 일을 두 번 한다.
- `loadConfig`가 로거를 받게 하기 — 설정이 로거에, 로거가 설정에 기대는 순환이 생긴다. 형식 결정만 떼어 내면 순환 없이 끝난다.

## 완료 기준

- [x] `config.test.ts` `loadLogFormat` 표(12행)와 `loadConfig(env).logFormat`이 같은 env의 `loadLogFormat(env)`와 같음
- [x] `index.test.ts` 프로덕션 DATABASE_URL 없음 행(프로덕션 기본 JSON 포함), `BFF_IDLE_TIMEOUT_SECONDS=999` 행. 기존 DB 연결 실패 행은 그대로
- [x] `revoke-user-sessions.test.ts` 프로덕션 DATABASE_URL 없음 행, `migrate.test.ts` `NODE_ENV=production BFF_LOG_FORMAT=pretty` 행
- [x] 변이 M1~M8 모두 1개 이상 실패
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(59회차 PR 2). 개발 설계 동의, 테스트 보완 두 가지를 더했다(아키텍처 동의).
  - migrate.test.ts 헬퍼가 상속 env에서 `DATABASE_URL`과 함께 `BFF_LOG_FORMAT`도 뺀다. migrate가 이 값을 따르게 되므로,
    셸에 값이 있으면 기존 두 행의 결과가 바뀌기 때문이다. 각 행이 형식 규칙을 직접 고정한다.
  - revoke-user-sessions.test.ts `runRevokeSessions`에 env 덮어쓰기 인자. 프로덕션 행은 `NODE_ENV=production`, `DATABASE_URL=''`.
    `assertProductionConfig`는 원래 값이 비었는지로 검사하고 첫 검사가 DATABASE_URL이라 메시지가 하나로 정해진다.
- 2026-12-16: 구현. migrate의 pretty 줄은 `stack=` 필드(줄바꿈 이스케이프)가 뒤에 붙으므로 한 줄인지와 `stack=ConfigError:`까지의 앞부분을 고정했다.
- 2026-12-16: 변이 8개 모두 1개 이상 실패(스크립트는 저장소 밖, 네 테스트 파일 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | M1 index `loadConfig`를 로거 앞으로 | 1 | index 프로덕션 DATABASE_URL 없음 |
  | M2 index `loadRuntimeConfig`만 로거 앞으로(절반 수정) | 1 | index `BFF_IDLE_TIMEOUT_SECONDS=999` |
  | M3 revoke `loadConfig`를 로거 앞으로 | 1 | revoke 프로덕션 DATABASE_URL 없음 |
  | M4 migrate 옛 NODE_ENV 규칙 | 1 | migrate `BFF_LOG_FORMAT=pretty` |
  | M5 `loadLogFormat`이 `BFF_LOG_FORMAT` 무시 | 17 | 단위 표 2행, JSON을 기대하는 진입점 행 전부 |
  | M6 잘못된 값도 그대로 반환 | 3 | 단위 표 yaml·JSON 행 |
  | M7 `loadConfig.logFormat`을 `'json'` 고정 | 7 | 같은 규칙 단언 중 pretty 행 |
  | M8 프로덕션 기본도 pretty | 5 | 단위 표 production 행, migrate·index 프로덕션 행 |

  M2에서는 프로덕션 DATABASE_URL 없음 행이 한 줄로 통과한다(`loadConfig`가 먼저 던지므로). 그래서 `loadRuntimeConfig` 행이 따로 있어야 한다.
- 2026-12-16: 아키텍처 대조 반영. deployment.md 문장이 `loadDatabaseUrl`도 T197부터라고 읽혔다. migrate는 T194부터 처리기 뒤에서 읽었으므로
  진입점별로 언제부터인지 나눠 적었다(이 문서의 작업 내용·범위 문장도 같게).
- 2026-12-16: 리뷰 반영. "내부 동작 변경" 문단과 전/후 표가 production만 적었다. local overlay에서 마이그레이션 Job 출력이 pretty에서 JSON으로 바뀌는 경우를 더했다. 코드 변경 없음.
