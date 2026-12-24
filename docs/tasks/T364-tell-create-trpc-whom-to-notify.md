# T364 — createTrpc가 알릴 곳을 만들 때 받는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-25
- 완료: 2026-12-25

## 배경

웹의 BFF 클라이언트(`apps/web/src/app/trpc.ts`의 `createTrpc`)는 세션이 끝난 것과 계정이 바뀐 것을 라우터에 알린다. main e0a09d3에서는 듣는 이를 여럿 받고 해제 함수를 돌려주는 구조(`createListeners`)로 알렸다. 그런데 그 기능을 쓰는 곳이 없다.

- 제품에서 등록하는 곳은 `router.tsx`의 `getRouter`뿐이다. 둘을 한 번씩만 등록하고, 돌려받은 해제 함수는 버린다. 라우터를 새로 만들면(SSR은 요청마다) `createTrpc`도 새로 만든다.
- 테스트도 세션 상실을 한 번씩 등록할 뿐이다. 둘 이상 등록하거나 해제하는 테스트는 없다. T353이 놓친 변이 셋 가운데 둘이 이 기능이었다.

그래서 읽는 사람이 쓰지 않는 구조를 지나가야 하고, `getRouter`의 첫 줄에서 받은 이름이 80줄 아래에서 무엇을 하는지 찾아야 했다. 등록을 빠뜨려도 타입 검사는 통과했다.

## 작업 내용

목적 하나: **알릴 곳을 `createTrpc`를 만들 때 받는다.**

```ts
export interface SessionListeners {
  onSessionLost: (lost: { checkingUser: boolean }) => void;
  onAccountChanged: () => void;
}

export function createTrpc({ onSessionLost, onAccountChanged }: SessionListeners): TrpcContext
```

- `createListeners`와, `TrpcContext`가 내주던 등록 함수 둘을 지운다.
- 두 함수는 모두 필수다. 빠뜨리면 타입 오류다.
- `getRouter`는 두 알림에 할 일을 `createTrpc`를 부르는 자리에 적는다. 할 일은 그대로다.
- 테스트는 `apps/web/src/app/trpc.fixture.ts`의 `createTestTrpc`로 만든다. 보려는 알림만 넘기고 나머지는 빈 함수로 채운다.

변경 신호를 받는 `subscribeTaskEvents`(`task-events.ts`)도 같은 이름의 두 함수를 만들 때 받는다.

### 뒤에서 만드는 `auth`를 먼저 적어도 되는 까닭

`onSessionLost`의 본문은 아래에서 만드는 `auth`와 `leaveForLogin`을 쓴다. 이 함수는 요청의 답이 온 뒤에만 불린다. `getRouter`는 처음부터 끝까지 동기로 돌아서, 답이 올 때는 `auth`가 이미 있다. 전에도 `signedOut`이 아래에서 만드는 `router`를 같은 방식으로 썼다.

### 설계와 다른 것

설계의 시안은 `SessionListeners`를 메서드 표기(`onSessionLost(lost): void`)로 적었다. 속성 표기로 바꿨다. TypeScript는 [메서드 표기의 인자를 느슨하게 견준다](https://www.typescriptlang.org/tsconfig/#strictFunctionTypes). `subscribeTaskEvents`의 타입도 속성 표기다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| 두 함수를 선택으로 두기 | 테스트는 편하지만, 제품이 빠뜨려도 타입 검사가 모른다 |
| 테스트마다 빈 함수를 적기 | 테스트에서 만드는 곳이 열네 군데라 보려는 것이 묻힌다 |

## 확인한 것

로컬에서 Node 24로 main e0a09d3과 견줬다.

- **웹 테스트 전체:** 앞뒤 모두 934개가 통과하고 이름이 같다. 새 테스트는 없다. 있던 테스트에서는 클라이언트를 만드는 줄만 바뀌었다.
- **변이:** 제품 코드를 틀리게 고친 20가지로 클라이언트, 쿠키, 계정 바뀜, 세션 상실, 라우터의 테스트 다섯 파일을 돌렸다. 19가지를 잡는다.

| 틀리게 고친 것 | `createTrpc`에서 | `getRouter`에서 |
| --- | --- | --- |
| 두 알림을 서로 바꾸거나 한쪽을 다른 쪽으로 | 잡는다 | 잡는다 |
| 부르지 않거나 아무 일도 하지 않음 | 잡는다 | 잡는다 |
| 계정이 바뀐 것을 두 번 알림 | 잡는다 | 잡는다 |
| 세션이 끝난 것을 두 번 알림 | 잡는다 | **놓친다** |
| 사용자를 확인하던 중이었는지를 틀리게 가림 | 잡는다 | 잡는다 |
| 알릴 곳을 빠뜨림 | - | 타입 오류이고 테스트도 잡는다 |

놓친 하나는 `getRouter`가 `leaveForLogin`을 잇달아 두 번 부르는 것이다. 웹 테스트 전체가 통과한다. main에서 같은 자리를 똑같이 고쳐도 `src/app`과 `router.test.ts`가 모두 통과하므로, 이 태스크로 생긴 빈틈이 아니다.

- 타입 검사, Biome, 의존 규칙이 통과했다.

## 대가와 한계

- 듣는 이가 둘 이상 필요해지면 `getRouter`에서 함수 하나로 묶어 넘겨야 한다.
- 실제 브라우저로는 보지 않았다.
- 사용자에게 보이는 변화는 없다.

## 완료 기준

- [x] `apps/web/src`에 `createListeners`가 없다
- [x] 알릴 곳을 하나라도 빠뜨리면 타입 오류다
- [x] 웹 테스트의 이름과 결과가 main과 같다
- [x] `createTrpc`가 두 알림을 바꾸거나, 부르지 않거나, 두 번 부르면 테스트가 실패한다
- [x] typecheck / web test / lint:deps / biome

## 대화 기록

> **사용자**(2026-12-12): 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**(2026-12-24): 주간 한도기 다찰때까지 회차진행해

> **Claude(코디네이터, 설계 전달)**: load28/tooday 115회차의 T364를 개발합니다. [중략]
>
> 문제: 웹의 createTrpc에 듣는 이를 여럿 두고 해제하는 구조가 있는데, 쓰는 곳이 없어 읽는 부담만 됩니다.
> 고치기: createTrpc({ onSessionLost, onAccountChanged })로 만들 때 알릴 곳을 받고 createListeners를 지웁니다. 둘 다 필수라 빠뜨리면 타입 오류가 됩니다.
>
> [중략]

> **Claude(개발)**: T364 설계에 동의하고 바로 구현합니다.
>
> - **안 쓰는 기능:** 듣는 이를 둘 이상 넣거나 해제하는 곳은 제품, 테스트, SSR 어디에도 없습니다. `getRouter`가 라우터를 새로 만들 때마다 `createTrpc`도 새로 만들어 등록도 따로입니다.
> - **만드는 순서:** `getRouter`는 끝까지 동기로 돌고 알림은 요청의 답이 온 뒤에만 불립니다. 그래서 `auth`가 아직 없을 때 불릴 수 없습니다.
> - **시점과 횟수:** 부르는 자리가 같고 지금도 한 번씩만 등록하므로 그대로입니다.
>
> 시안과 하나만 다르게 합니다. `SessionListeners`의 두 함수를 메서드 표기 대신 속성 표기로 적습니다. `subscribeTaskEvents`의 타입과 모양이 같고, 인자 타입도 더 엄격하게 검사됩니다.

## 작업 로그

- 2026-12-25: 설계의 근거를 main에서 확인하고 `createTrpc`가 알릴 곳을 만들 때 받게 했다. 웹 테스트 전체를 main과 견주고 변이를 로컬에서 돌렸다.
