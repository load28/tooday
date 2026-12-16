# T193 — 로그용 오류 메시지 변환이 어떤 값에도 문자열을 돌려준다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/logging.ts`의 `errorMessage`(T191)는 `error instanceof Error ? error.message : String(error)`였다.
이 식은 `instanceof`·`message` 읽기·`String` 중 하나에서 던지는 모든 값에서 던졌다. 실측한 예(Bun 1.4.4):

| 값 | 던지는 곳 | 오류 |
| --- | --- | --- |
| 프로토타입 없는 객체(`Object.create(null)`) | `String` | TypeError `No default value` |
| toString이 던지는 객체 | `String` | toString이 던진 값 |
| toString·valueOf가 모두 객체를 돌려주는 객체 | `String` | TypeError `No default value` |
| 폐기된 Proxy | `instanceof` | TypeError `Proxy has already been revoked` |
| getPrototypeOf 트랩이 던지는 Proxy | `instanceof` | 트랩이 던진 값 |
| message getter가 던지는 Error | `error.message` | getter가 던진 값 |
| `Symbol.toPrimitive`가 던지는 객체 | `String` | 메서드가 던진 값 |
| `Symbol.toPrimitive`가 객체를 돌려주는 객체 | `String` | TypeError `Symbol.toPrimitive returned an object` |
| get 트랩이 던지는 Proxy | `String` | 트랩이 던진 값 |
| message 읽기에서 던지는 Error의 Proxy | `error.message` | 트랩이 던진 값 |
| 폐기된 함수 Proxy | `instanceof` | TypeError `Proxy has already been revoked` |

던지지는 않지만 반환 타입 `string`을 어기는 값도 하나 있었다: `message`가 문자열이 아닌 Error는 그 값을 그대로 돌려줬다.

호출하는 운영 코드 11곳(T191 표)은 모두 catch 처리기 안이다. 여기서 던지면 원래 오류 로그가 사라지고, `void runNow()`(periodic-job.ts)·
`void probe()`(heartbeat.ts)처럼 결과를 받는 곳이 없는 Promise는 처리되지 않은 거절이 된다. Bun 1.4.4는 이때 프로세스를 exit 1로 끝낸다
(실측: `Promise.reject(Object.create(null))` 한 줄 스크립트가 exit 1, 1초 뒤 줄이 찍히지 않음. 실제 `startPeriodicJob`·`startHeartbeat`도 같음 —
57회차 아키텍처 노트 measure/out-*.txt). Bun 블로그 v1.2.17은 `--unhandled-rejections` 플래그(`throw`·`strict`·`warn`·`none`)를 소개하지만
기본 모드가 무엇인지는 적지 않는다("Bun's default behavior remains unchanged") — 그래서 기본 동작은 실측으로 확인했다.

근거(원문 확인):
- `String(x)`의 변환 규칙: MDN `String` "String coercion" — 객체는 "`[Symbol.toPrimitive]()` (with `"string"` as hint), `toString()`, and `valueOf()`
  methods, in that order"로 원시값이 된 뒤 문자열이 되고, "`String(x)` uses the same algorithm to convert `x`, except that Symbols don't throw a
  `TypeError`". 그래서 symbol은 `String`에서 던지지 않는다(템플릿 리터럴이었다면 던진다).
- 원시값으로 못 바꾸면 던짐: MDN JavaScript data structures "Primitive coercion" — "if neither is present, or neither returns a primitive,
  a `TypeError` is thrown"; "`[Symbol.toPrimitive]()` method, if present, must return a primitive — returning an object results in a `TypeError`".
  명세 위치는 ECMA-262 2026 목차로 확인: ToPrimitive §7.1.1, OrdinaryToPrimitive §7.1.1.1, ToString §7.1.17.
- `instanceof`가 프로토타입을 읽음: ECMA-262 2026 목차 OrdinaryHasInstance §7.3.21. MDN `handler.getPrototypeOf()` — 이 트랩이 가로채는 연산에
  `instanceof`가 있다.
- 폐기된 Proxy: MDN `Proxy.revocable()` — "any trap to a handler throws a `TypeError`", "`typeof proxy; // "object", typeof doesn't trigger any trap`".
  그래서 대체 문자열의 재료로 `typeof`만 쓴다(`Object.prototype.toString.call(폐기된 Proxy)`는 실측에서 던짐).
- 대체 문자열에 값 내용을 싣지 않음: OWASP Logging Cheat Sheet "Data to exclude"(민감 데이터·개인정보 등). 던져진 객체에 무엇이 들었는지 모른다.
  Node `util.inspect`는 같은 값을 던지지 않고 다루지만(`[Object: null prototype] {}`, `<Revoked Proxy>`) 객체 내용을 쏟으므로 쓰지 않는다.

ECMA-262 절의 알고리즘 본문은 이 환경에서 tc39.es 페이지가 목차만 읽혀 단계 원문까지는 대조하지 못했다. 절 번호는 목차, 동작은 MDN과 실측으로 확인했다.

## 작업 내용

`errorMessage` 본문을 try/catch 하나로 바꾼다.

```ts
try {
  return String(error instanceof Error ? error.message : error);
} catch {
  return `[unprintable ${typeof error}]`;
}
```

- 출력이 바뀌는 값은 두 범주다: `instanceof`·`message` 읽기·`String` 중 하나에서 던지는 모든 값(→ `[unprintable <typeof>]`, 위 표는 그 예)과
  `message`가 문자열이 아닌 Error(→ `String(message)`). 그 밖의 입력은 바이트 단위로 같다(`String(문자열)`은 그대로).
- `instanceof`·`message` 읽기·`String` 모두 try 안에 둔다. `String`만 감싸면 `instanceof`나 `message` 읽기에서 던지는 값(폐기된 Proxy, 프로토타입 트랩·message 읽기에서 던지는 Proxy, message getter가 던지는 Error 등)은 모두 그대로 던진다.
- 바꾸지 않는 것: 호출 11곳, 이름·스택 미포함(T191), `app.ts` onError의 stack(Hono는 Error만 넘김, T191).
- 운영 문서에 로그 `message` 필드 형식을 설명하는 곳이 없어(`grep -rn "errorMessage\|String(error)" docs` → T191 태스크 문서뿐) 형식 설명은 logging.ts 주석에 둔다.

기각한 대안:
- 대체로 `util.inspect(값)` — 객체 내용이 로그에 들어간다(위 OWASP).
- 대체로 빈 문자열 또는 고정 문자열 — 함수인지 객체인지조차 남지 않는다.
- catch에서 다시 `String(값)` — 같은 값이 다시 던진다.

이번 범위 밖(다음 후보 E3): 로거 직렬화 자체가 던질 수 있는 것 — `JSON.stringify`가 BigInt·순환 필드에서 TypeError(logging.ts의 `renderPrettyLine`·`createLogger`).

## 완료 기준

- [x] `errorMessage` 본문이 try/catch 하나, 대체 문자열에 값 내용 없음
- [x] main 코드로 새 테스트 실패(던지던 값 + 통합), 바꾸지 않는 입력(기존 9종 + symbol·bigint·일반 객체)은 그대로 통과
- [x] 변이 N1~N6 모두 1개 이상 실패
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(57회차 E2a). 개발 설계 동의.
- 2026-12-16: 구현. `errorMessage`를 try/catch로, logging.ts 주석 갱신. logging.test.ts: 기존 "던진다 — 지금 동작을 고정한다" 테스트를 지우고
  던지지 않는 10종 표 추가(6종 + 내용이 든 프로토타입 없는 객체 + 함수 + message가 객체·프로토타입 없는 객체인 Error), 바꾸지 않는 쪽에 symbol·bigint·일반 객체 추가.
  periodic-job.test.ts: work가 `Object.create(null)`로 거절해도 `runNow()`가 이행하고 `message: '[unprintable object]'` 한 줄만 남는 통합 테스트.
- 2026-12-16: 변이 7개 모두 1개 이상 실패(스크립트는 저장소 밖, logging.test.ts·periodic-job.test.ts 42개 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | N1 옛 동작 | 11 | 던지던 6종, 함수, message 두 종, 통합 |
  | N2 `String`만 try로 감쌈 — 절반 수정 | 4 | 폐기된 Proxy, getPrototypeOf Proxy, message getter, message가 프로토타입 없는 객체 |
  | N3 message에 `String` 없음 | 2 | message가 객체인 Error, message가 프로토타입 없는 객체 |
  | N4 대체를 `util.inspect`로 | 10 | 내용이 든 프로토타입 없는 객체 외 |
  | N5a 대체를 `''`로 | 10 | 6종, 함수, 통합 |
  | N5b 대체를 typeof 없이 `[unprintable object]` 고정 | 1 | toString이 던지는 함수 |
  | N6 catch에서 다시 `String(값)` | 10 | 6종, 함수, 통합 |
- 2026-12-16: 리뷰 반영(문서만). 던지는 값을 6종이 아니라 범주("`instanceof`·`message` 읽기·`String` 중 하나에서 던지는 모든 값")로 쓰고 표는 예로 두며,
  리뷰 실측 5종(`Symbol.toPrimitive`가 던지거나 객체를 돌려주는 객체, get 트랩이 던지는 Proxy, message 읽기에서 던지는 Error의 Proxy, 폐기된 함수 Proxy)을
  더했다(Bun 1.4.4에서 main은 모두 던지고 이 PR은 `[unprintable <typeof>]`). `String()` 규칙 인용을 MDN `String` "String coercion"으로 바꾸고
  TypeError 문장만 Data structures "Primitive coercion"에 남겼다.
- 2026-12-16: 리뷰 재확인 반영(문서만). "`String`만 감싸면" 문장도 6종 기준으로 좁아, `instanceof`·`message` 읽기에서 던지는 값의 범주로 고쳤다.
- 2026-12-16: T192(e8bc904)를 머지 커밋으로 받았다. 충돌은 index.md 끝 행뿐(번호순으로 T192, T193). `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7.0.15): 803 pass / 0 skip / 0 fail. typecheck·biome 통과.
