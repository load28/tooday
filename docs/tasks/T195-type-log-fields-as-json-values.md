# T195 — 로그 필드 값을 JSON으로 직렬화되는 타입으로 계약한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/logging.ts`의 `Logger` 세 메서드(7~9행), `buildLogRecord`(44·47·48행), `renderPrettyLine`(61행),
`createLogger` 안 `write`(72행)와 `apps/bff/src/platform/log-throttle.ts`의 `ThrottledWarn`(6행)은 필드를 `Record<string, unknown>`으로 받았다.
json 포맷은 레코드 전체를, pretty 포맷은 문자열이 아닌 값마다 `JSON.stringify`로 바꾸므로, 어떤 값이든 컴파일을 통과해 직렬화에서 던질 수 있었다.

- MDN `JSON.stringify()` "Exceptions": `TypeError` — "Thrown in one of the following cases: `value` contains a circular reference. A `BigInt` value
  is encountered." 명세 위치는 ECMA-262 2026(17th edition) 목차로 확인: `JSON.stringify` §25.5.4, SerializeJSONProperty §25.5.4.2,
  SerializeJSONObject §25.5.4.5, SerializeJSONArray §25.5.4.6. 이 환경에서 tc39.es 페이지는 목차만 읽혀 단계 원문까지는 대조하지 못했다.
  던지는 동작은 MDN과 아래 실측으로 확인했다.
- 실측(Bun 1.4.4): `JSON.stringify({ v: 1n })` → TypeError "JSON.stringify cannot serialize BigInt.", 자기 자신을 가리키는 객체 → TypeError
  "JSON.stringify cannot serialize cyclic structures." 57회차 실측(아키텍처 노트 measure/e3-logger-throw.ts.txt)에서 json·pretty 로거 모두 같은 TypeError.
- 로거는 대부분 catch 처리기 안에서 불린다. 여기서 던지면 원래 로그가 사라지고 결과를 받는 곳이 없는 Promise는 처리되지 않은 거절이 된다(T193 배경).
- 지금 던지는 값을 넘기는 호출부는 없다: 아래 타입을 적용했을 때 앱 코드 tsc 오류 0(58회차 아키텍처 실측 7, 개발 재확인).
- docs/conventions/type-safety.md — 계약을 한 곳에 선언하고 어긋남을 컴파일 타임에 잡는다.

## 작업 내용

logging.ts에 계약을 선언하고, 필드를 받는 모든 자리를 그 타입으로 바꾼다.

```ts
export type LogFieldValue = string | number | boolean | null | undefined | readonly string[];
export type LogFields = Record<string, LogFieldValue>;
```

- 적용: `Logger` 세 메서드, `buildLogRecord`의 fields 인자·반환·지역 `safe`, `renderPrettyLine`의 fields, `write`의 fields, `ThrottledWarn`의 fields.
- 집합을 이렇게 정한 이유: 모두 `JSON.stringify`가 던지지 않는 값이다. 배열은 지금 쓰는 문자열 배열만 넣었다
  (index.ts `pending`·`migrationsApplied`, migrate.ts `applied`). 늘릴 때는 던지지 않는 값만 넣고 타입 테스트에 허용 줄을 더한다.
- `ThrottledWarn`도 함께 좁힌다. `{ ...Record<string, unknown>, suppressed }`처럼 추가 속성과 함께 펼친 객체는 좁은 index signature 인자에도
  통과하므로, `ThrottledWarn`이 넓으면 그 안의 `logger.warn` 호출로 계약이 샌다(57회차 교훈).
- 바뀌지 않는 것: 실행 동작(json·pretty 출력 — 기존 테스트 그대로 통과, 허용 값의 출력은 새 테스트로 고정), 예약 키 처리, 개행 이스케이프,
  호출부 코드(타입 오류 0이라 고칠 곳 없음), 테스트의 가짜 로거(넓은 인자 함수는 좁은 인자 자리에 그대로 대입된다).

알려진 한계(타입으로 막지 못함): 일반 호출부에서도 `unknown` 레코드를 추가 속성과 함께 펼치면 통과한다. TypeScript 6.0.3으로 `LogFields`
인자에 넣어 실측했다.

| 넘긴 값 (`r: Record<string, unknown>`) | 결과 |
| --- | --- |
| `r` | 거부(TS2345) |
| `{ ...r }` | 거부(TS2345) |
| `{ ...r, x: 1 }` | 통과 |

지금 로거 필드를 펼치는 곳은 4곳이고 모두 좁은 타입이다: revoke-user-sessions.ts 44행(`Record<string, string | number>`),
tombstone-sweeper.ts 70행(삭제 건수 객체), log-throttle.ts 30행(이번에 `LogFields`), security-events.ts 38행(`SecurityEventFields`의 값 타입).
새 호출부가 `unknown` 값을 펼치지 않는 것은 리뷰에서 본다.

기각한 대안:
- 재귀 JSON 타입(`JsonValue = … | JsonValue[] | { [k: string]: JsonValue }`) — 자기 자신을 가리키는 객체도 이 타입으로 선언할 수 있어
  순환을 막지 못하고, 지금 쓰지 않는 중첩 객체까지 열어 둔다.
- 로거 안에서 직렬화를 try/catch로 감싸 대체 출력 — 실행 동작이 바뀌고, 던지는 값이 들어오는 것 자체는 그대로 둔다.
  컴파일에서 막으면 지금 호출부 오류 0이라 동작을 바꾸지 않고 끝난다.

## 완료 기준

- [x] `grep -n "Record<string, unknown>" apps/bff/src/platform/logging.ts apps/bff/src/platform/log-throttle.ts` → 0줄
- [x] 타입 테스트: 허용 값(문자열·숫자·불리언·null·undefined·문자열 배열)은 컴파일되고 출력이 그대로, 거부 값은 `@ts-expect-error` 한 줄씩
  (Logger 세 메서드, `buildLogRecord`, `renderPrettyLine`, `ThrottledWarn`), 배열은 bigint 배열·객체 배열 둘 다
- [x] 변이 E1~E7(부분 변이 E2a~c, E4c 포함) 모두 typecheck 실패
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(58회차 E3). 개발 설계 동의, 보완 2건(일반 호출부 펼침 한계를 이 문서에 실측과 함께 적음, 타입 테스트는 출력 없는
  `Logger`로)을 아키텍처가 받아들였다.
- 2026-12-16: 구현. logging.ts·log-throttle.ts를 `LogFields`로. logging.test.ts에 허용 줄(json·pretty 출력 고정)과 거부 줄
  (bigint를 info·warn·error 각각, bigint 배열, 중첩 객체, Date, 함수, `unknown` 값, `unknown` 레코드, `buildLogRecord`에 `unknown` 값,
  `renderPrettyLine`에 Date). 거부 줄은 아무것도 하지 않는 `Logger`와 직렬화에서 던지지 않는 값으로 실행돼도 던지지 않는다.
  log-throttle.test.ts 도우미 타입을 `LogFields`로, `ThrottledWarn`에 bigint와 `unknown` 레코드 거부 줄.
- 2026-12-16: 변이 13개 모두 typecheck 실패(실패 = 오류 또는 "Unused '@ts-expect-error' directive", 스크립트는 저장소 밖).

  | 변이 | 실패 줄 수 | 대표 |
  | --- | --- | --- |
  | E1 `ThrottledWarn`만 넓게 | 3 | log-throttle.test.ts 거부 줄 2개 |
  | E2 `Logger` 세 메서드 넓게 | 13 | logging.test.ts의 Logger 거부 줄 9개, `write`에 넘기는 3곳, log-throttle.test.ts 도우미 |
  | E2a/E2b/E2c 한 메서드만 넓게 | 8/3/2 | 그 메서드의 bigint 거부 줄 |
  | E3 bigint 포함 | 4 | bigint 거부 줄 |
  | E4a `unknown[]` 포함 | 1 | bigint 배열 거부 줄 |
  | E4c `readonly object[]` 포함(리뷰 반영 뒤) | 1 | 객체 배열 거부 줄 |
  | E4b `object` 포함 | 5 | bigint 배열·중첩 객체·Date·함수 거부 줄, `renderPrettyLine`의 Date 거부 줄 |
  | E5 문자열 배열 뺌 | 6 | index.ts 2곳·migrate.ts 1곳 + 허용 줄 3 |
  | E6a null 뺌 | 3 | 허용 줄(앱 코드 오류 없음) |
  | E6b boolean 뺌 | 5 | 허용 줄 + index.ts `migrateOnBoot`, shutdown.ts `forced` |
  | E7a `buildLogRecord` 인자만 넓게 | 2 | 그 거부 줄 |
  | E7b `renderPrettyLine` 인자만 넓게 | 1 | 그 거부 줄 |
- 2026-12-16: 리뷰 반영. `LogFieldValue`에 `readonly object[]`를 더하는 변이(E4c)가 typecheck를 통과했다(배열 거부 줄이 bigint 배열뿐).
  객체 배열에는 순환 객체가 들어갈 수 있어 직렬화에서 던진다. logging.test.ts에 객체 배열 거부 줄(`{ list: [{}] }`)을 더했다.
  변이를 다시 돌려 14개 모두 실패(E4c 1줄 — 객체 배열 거부 줄; 앞 줄로 바뀐 실패 줄 수: E2 14, E2a 9, E4a 2, E4b 6).
- 2026-12-16: `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis): 806 pass / 0 skip / 0 fail. typecheck·biome check·lint:deps 통과.
- 2026-12-16: T194(e414dfa)를 머지 커밋으로 받았다. 충돌은 index.md 끝 행뿐(번호순으로 T194, T195). T194의 `process_fatal_error` 필드(origin·message·stack)는
  `LogFields`에 맞아 typecheck 통과. 변이 14개 다시 모두 실패. `scripts/ci/bff-test-no-skip.sh`: 818 pass / 0 skip / 0 fail. biome·lint:deps 통과.
