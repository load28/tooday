# T417 — 브리지 계약을 packages/shared에 두고 예시 JSON으로 고정한다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

웹(TypeScript), iOS(Swift), Android(Kotlin)가 함께 볼 브리지 계약이 코드에 없다. 설계의 시안
(`docs/native-bridge-design.md`의 "계약")은 `nativeCapabilitiesSchema`, 이벤트, 오류 답의 모양을 정하지 않았다.
뒤이을 웹 프로토콜과 iOS Dispatcher PR이 이 계약에 기댄다.

근거: [JSON-RPC 2.0](https://www.jsonrpc.org/specification), [type-safety.md](../conventions/type-safety.md)의
"단일 선언, 파생 사용".

## 작업 내용

- `packages/shared/src/native-bridge.ts`: 1단계의 메서드 `initialize`, `session.renew`, `account.open`과 이벤트
  `initialized`, `cookies.changed`, 오류 코드, 요청, 이벤트, 답의 봉투. 타입은 모두 여기서 끌어낸다.
- `packages/shared/src/native-bridge.examples.json`: 봉투까지 든 실제 메시지. Swift와 Kotlin 테스트가 경로로 읽을
  파일이라 내보내지 않는다. `tolerated`는 받아야 하는 답, `rejected`는 거절해야 하는 답이다. 오류 예시의 `name`은
  `NATIVE_ERROR_CODES`의 이름이고, 봉투 안의 `message`는 사람이 읽을 설명이라 코드를 가리는 데 쓰지 않는다.
- 이벤트는 `webToNativeEvents`다. 2단계에 앱이 웹으로 보내는 이벤트가 들어오므로 이름에 방향을 드러낸다.
- **능력의 이름은 메서드 이름이고, 스키마는 글자 배열로 받는다.** `picklist`로 좁히면 새 앱이 모르는 능력을 알릴 때
  연결이 통째로 실패한다. 모르는 칸과 모르는 오류 코드도 받는다.
- **`params`는 비어도 `{}`를 싣는다.** 없는 경우를 따로 다루지 않게 한다. 타입은
  `v.record(v.string(), v.never())`에서 끌어내 `{}`만 컴파일된다. `result`에 쓰면 모르는 칸을 거절하므로 `params`에만 쓴다.
- **`result`와 `error`가 함께 있는 답은 거절한다.** JSON-RPC 2.0의 5절은 둘을 함께 싣지 못하게 한다. 막지 않으면 union의
  첫 갈래가 맞아 `error`가 조용히 사라지고 실패가 성공으로 읽힌다. 값이 `null`이어도 칸이 있으면 거절하므로, 앱은 쓰지
  않는 칸을 빼고 보낸다.
- **`id`가 `null`인 답은 일부러 받지 않는다.** JSON-RPC 2.0은 요청의 `id`를 읽지 못하면(-32700, -32600) `id`를 `null`로
  답하게 하지만, 웹은 어느 요청의 답인지 알 수 없다. 읽지 못한 메시지에는 앱이 답하지 않고, 웹은 시간 초과로 처리한다.

기각한 대안:

| 대안 | 까닭 |
| --- | --- |
| 2~4단계의 메시지까지 미리 넣기 | 쓰는 곳이 없어 맞는지 확인할 수 없다 |
| JSON Schema에서 타입 만들기 | 메서드가 스물을 넘을 때로 정했다(`native-bridge-design.md` 8절) |
| 시간 제한을 계약에 넣기 | 웹 프로토콜의 정책이다 |

로그아웃을 앱에 알리는 요청은 아직 정하지 않아 넣지 않았다.

한계: 고를 수 있는 값의 빠짐 검사는 `params`와 `result`의 최상위 `picklist`만 본다. 배열, 중첩된 객체, `optional` 안의
`picklist`는 보지 않는다. 지금 계약에는 그런 칸이 없다.

## 완료 기준

- [x] 예시에 나온 메서드, 이벤트, 오류 코드, `status`와 `screen`의 값이 계약과 같은 집합이다.
- [x] `tolerated`와 `rejected`를 뺀 예시에 계약이 모르는 칸이 없다.
- [x] 모르는 능력, 칸, 오류 코드가 든 답을 받는다.
- [x] `result`와 `error` 가운데 하나만 있지 않은 답(값이 `null`인 칸 포함)을 거절한다.
- [x] `test`, `typecheck`, `biome check`, `lint:deps`
- [x] `README.md`의 계약 파일 목록에 `native-bridge`를 더한다.

## 대화 기록

> **사용자**: 자 이 지침을 이용해서 설계된 네이티브 앱 연동을 시작해보자

## 작업 로그

- 2027-01-01: 계약, 예시, 테스트를 더했다. 변이 26개를 하나씩 넣어 `native-bridge.test.ts`가 모두 실패하는지 보고 되돌렸다.
  메서드, 이벤트, 오류 코드, `status`, `screen`을 계약에만 더하기, 메서드, 이벤트, 오류 코드를 예시에만 더하기,
  `capabilities`를 `picklist`로 좁히기, 예시의 칸 이름 바꾸기, `result`와 `error`를 함께 받기가 들어 있다.
- 2027-01-01: 웹의 `vite build`를 main과 이 변경에서 한 번씩 돌렸다(bun 1.3.13). `.output/public`의 JS 파일 36개가 이름과
  내용까지 같다(압축 전 합계 1,089,091바이트). 아직 이 계약을 쓰는 웹 코드가 없어 묶음에 들어가지 않는다.
- 2027-01-01: shared와 web 테스트, `typecheck`, `biome check`, `lint:deps`가 통과했다. BFF 테스트는 임시 PostgreSQL 16과
  Redis 7에서 2,060개 가운데 13개가 실패했다. 실패한 파일 7개만 main에서 돌려도 같은 13개가 실패한다. 로컬 bun은 1.3.13이고
  레포 지정은 1.4.5다. 빌드한 웹과 BFF를 임시 DB에 붙여 `/login`, 가입, 로그인한 `/today`가 200인 것을 봤다.
- 2027-01-01: 리뷰와 설계 대조의 지적을 반영했다. 봉투 스키마 셋을 계약에 모으고, `rejected` 예시를 더하고, `tolerated`를
  `account.open`, 성공과 오류의 봉투, 오류의 `data`까지 넓혔다. 변이를 37개로 늘려 모두 실패하는 것을 보고 되돌렸다. 더한 것에는
  `absent`를 `nullish`로 바꾸기(두 갈래 함께, 한쪽씩), 봉투와 오류 객체와 `account.open`의 `result`를 `strictObject`로 바꾸기,
  `denied`와 `busy`의 값 바꾸기가 들어 있다.
- 2027-01-01: 요청과 이벤트 봉투의 `method`를 `v.picklist(Object.keys(...))`로 두니 쓰는 곳이 없는데도 웹 묶음이 1,452바이트
  늘었다. `v.string()`으로 두니 JS 파일 36개가 다시 main과 같다. 이름이 계약에 있는지는 테스트가 본다. shared와 web 테스트,
  `typecheck`, `biome check`, `lint:deps`가 통과했고, 임시 DB에 붙인 웹과 BFF에서 `/login`, 가입, 로그인한 `/today`가 200이다.
- 2027-01-01: main을 받았다. 빈 `params`에 칸을 넣는 줄을 `@ts-expect-error`로 두어, `emptyParams`를 `v.object({})`로 되돌리면
  `typecheck`와 테스트가 모두 실패하는 것을 봤다.
