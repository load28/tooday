# T400 — Redis로 받은 동기화 소식의 종류를 빠뜨리면 컴파일이 실패한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

Pod끼리는 Redis로 세 종류의 소식을 주고받는다: `change`(데이터가 바뀜), `revoked`(세션 폐기), `seat-taken`(SSE 자리를 이어받음).
받는 쪽은 종류로 갈라 전하는데(main 24e4812, `apps/bff/src/platform/redis-sync-broker.ts:135`), 값을 돌려주지 않는 `switch`라 종류를 빠뜨려도 컴파일된다.

```ts
switch (message.type) {
  case 'change':
    this.local.notify(message.userId);
    break;
  …
}
```

`syncMessageSchema`에 종류를 더하고 여기를 빠뜨리면, 다른 Pod의 그 소식은 오류나 로그 없이 버려진다. 보내는 쪽도 세 메서드가 저마다 "내 Pod에 전한다, Redis로 보낸다"를
적고 있어, 새 메서드가 내 Pod에 전하는 줄을 빠뜨려도 알려 주는 것이 없었다.

## 작업 내용

목적 하나: **소식의 종류를 더하고 처리를 빠뜨리면 컴파일이 실패하게 한다.**

- `deliverLocally(event)` 하나가 종류마다 내 Pod의 누구에게 전할지를 적고, 끝에 `default: event satisfies never;`를 둔다
  ([Exhaustiveness checking](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#exhaustiveness-checking)).
- 받는 쪽(`receive`)과 보내는 쪽(`broadcast`)이 그것을 부른다. `broadcast`가 내 Pod에 전한 뒤 봉투(`v`, `origin`)를 붙여 Redis로 보내므로, 세 메서드는 무슨 소식인지만 적는다.
  Redis로 보내기만 하던 `publish` 메서드는 `broadcast`에 합쳐 없앤다.
- `SyncEvent`는 스키마에서 나온 `SyncMessage`에서 봉투를 뺀 타입이다. `Omit`을 합집합에 바로 쓰면 종류와 필드의 짝이 사라지므로 종류마다 나눠 뺀다
  ([Distributive Conditional Types](https://www.typescriptlang.org/docs/handbook/2/conditional-types.html#distributive-conditional-types)).
- 내 Pod에 먼저 전하고 Redis로 보내는 차례와 보내는 JSON을 테스트 하나로 고정한다. main에도 이 차례를 보는 테스트가 없었다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| `receive`의 `switch`에 `default` 두 줄만 더하기 | 받는 쪽만 막는다. 새 메서드가 `this.publish`로 보내기만 하고 내 Pod에 전하지 않아도 통과한다(아래 표) |
| 종류를 이름으로 삼는 함수 표 | 종류와 인자를 짝지으려면 제네릭이 겹쳐 읽기 어렵다 |
| lint 규칙 | 도구 설정이 늘어난다 |

## 확인한 것

작업 환경에 의존성이 없어 CI의 임시 커밋으로 재고 되돌렸다. main은 24e4812다.
아래 값은 따로 적지 않으면 마지막 코드로 잰 [실행 C](https://github.com/load28/tooday/actions/runs/52967712183)의 것이다.

**종류(`renamed`)를 더하고 하나를 빠뜨렸을 때.** 줄마다 세 코드에 같은 변이를 넣었고, 동기화 관련 테스트 파일 여섯은 모두 통과했다. 막는 것은 타입 검사뿐이다.

| 변이 | main | `default` 두 줄만 | T400 |
| --- | --- | --- | --- |
| 스키마에만 더하고 `case`를 적지 않음 | 통과 | TS1360 | TS1360 |
| `case`는 적고, 새 메서드가 `this.publish`로 보내기만 함(내 Pod에 안 전함) | 통과 | 통과 | TS2339 |

```
src/platform/redis-sync-broker.ts(152,15): error TS1360: Type 'Omit<{ type: "renamed"; v: 1; userId: string; origin: string; }, "origin" | "v">' does not satisfy the expected type 'never'.
src/platform/redis-sync-broker.ts(123,10): error TS2339: Property 'publish' does not exist on type 'RedisSyncBroker'.
```

**main과 같은가.** main의 브로커와 고친 브로커에 같은 일을 시키고 기록을 견줬다. 기록은 부른 리스너와 값, 보낸 JSON 글자, 경고, 던진 예외, 그 차례다.

- 테스트 더블로 일 12개짜리 무작위 차례 3,000개를 돌렸고 다른 것은 0개다. 모르는 종류, 틀린 형식, 자기가 보낸 소식, 던지는 리스너, 실패하거나 바로 던지는 발행이 들어 있다.
- 모르는 종류는 `parseSyncMessage`가 `null`로 거르므로 `deliverLocally`까지 오지 않는다. 진짜 Redis로 모르는 종류 100개를 보낸 뒤에도 두 브로커 모두 구독이 살아 있고, 이어 보낸 세 종류를
  하나씩 받았으며, 로그는 없었다.

**변이 21개.** 타입 검사와 테스트 파일 여섯을 따로 돌려 나눠 셌다.

- 타입 검사에서 멈춘 것 10
  - 테스트는 통과한 것 5: 종류를 스키마에만 더함 2(필드 없음, 있음), 종류와 보내는 메서드만 더함, 새 메서드가 `this.publish`로 보내기만 함, `Omit`을 합집합에 바로 씀
  - 테스트도 실패한 것 5: `case`를 지움 3, `break`를 지움, Redis로 안 보냄(쓰지 않는 `SyncMessage`와 `deps`가 남아 멈춤)
- 타입은 통과하고 테스트가 잡은 것 8: 폐기를 변경으로 전함, 내 Pod에 안 전함, 받은 것을 안 전함, 받은 것을 다시 퍼뜨림, 자기가 보낸 것을 또 받음, 자리 알림을 폐기로 보냄,
  발행 실패를 경고로 남기지 않음, Redis로 먼저 보냄(처음 잰 [실행 A](https://github.com/load28/tooday/actions/runs/52964928762)에서는 놓쳐서 테스트를 더했다)
- 놓친 것 3: `default`를 지움, `default`를 지우고 종류를 스키마에만 더함, 새 메서드가 `this.deps.publisher.publish`를 직접 불러 보내기만 함

BFF 테스트는 실행 A에서 2,043개가 통과했고 건너뛴 것은 없다. 그 뒤 하나를 더했고 `publish`를 합쳤으며, 그 뒤의 전체 테스트는 PR의 CI에서 본다. 기존 테스트는 고치지 않았고, 더한 테스트는 main의
브로커에서도 통과한다.

## 대가와 한계

- 사용자에게 보이는 것은 달라지지 않는다. 막는 것은 종류를 더할 때의 빠뜨림이다.
- `default` 줄을 지우면 이 확인은 사라지고, 알려 주는 검사나 테스트는 없다.
- 새 메서드가 `this.deps.publisher.publish`를 직접 불러 보내기만 하면 여전히 통과한다. 보낼 때는 `broadcast`를 쓴다.
- 컴파일러는 종류마다 적은 처리가 맞는지는 보지 못한다. 그것은 테스트로 본다.
- 배포 중에 옛 Pod는 새 종류를 버린다. 전과 같고 컴파일러가 볼 수 없으므로, 종류를 더할 때 따로 따진다.
- 보내는 메서드에서 내 Pod의 브로커까지는 `broadcast`와 `deliverLocally`를 거쳐 읽는다. main에서는 메서드가 바로 불렀다.

## 완료 기준

- [x] 스키마에 종류를 더하고 처리를 빠뜨리면 `tsc`가 실패한다
- [x] 보내는 쪽과 받는 쪽이 같은 메서드로 전하고, 기존 테스트가 고치지 않고 통과한다
- [x] 보내는 JSON, 리스너를 부르는 차례, 모르는 종류를 받았을 때가 main과 같다
- [x] type-safety.md에 실례를 적는다
- [x] typecheck / biome(실행 C). lint:deps와 전체 테스트는 PR의 CI에서 본다

## 대화 기록

> **사용자**(2026-12-31): 회차 하나 더하자

> **Claude(코디네이터, 설계 전달)**: load28/tooday 123회차 T400의 개발 세션입니다. 목적은 하나입니다: Redis로 받은 동기화 소식의 종류를 더하고 처리를 빠뜨리면 컴파일 오류가 나게 합니다. 동작은 바꾸지 않습니다.
>
> [중략]
>
> 특히 볼 것
> - 모르는 종류의 소식을 받았을 때(배포 중 새 Pod가 보낸 것)의 동작이 main과 같은지. 스키마 확인에서 걸러지는지, 예외로 구독이 끊기지 않는지
> - 보내는 쪽과 받는 쪽을 함수 하나로 묶어 읽는 사람이 더 쉬운지. 아니면 이견으로 알립니다.
>
> [중략]

> **Claude(개발)**: T400 설계에 동의하고, 이어서 구현합니다. main 24e4812에서 확인했습니다.
>
> - **문제:** `receive`의 `switch`는 값을 돌려주지 않아, 스키마에 종류만 더하면 컴파일되고 그 소식은 조용히 버려집니다.
> - **함수 하나로 묶기:** 두 줄(`default: … satisfies never`)만 더해도 받는 쪽은 막힙니다. 다만 새 종류를 보낼 때 자기 Pod에 전하는 일을 빠뜨리는 실수는 남아서, 묶는 쪽에 동의합니다. 이 차이는 재서 확인하겠습니다.
> - **시안과 다르게 할 것:** `deliverTo(local, event)`를 파일 위쪽의 함수 대신 클래스의 `deliverLocally(event)`로 둡니다. 보내기와 받기 바로 옆에서 읽힙니다.
>
> [중략]

## 작업 로그

- 2026-12-31: 설계의 시안을 클래스의 메서드로 옮겨 구현했다. main과의 비교와 변이를 CI의 임시 커밋으로 돌렸다(실행 A).
- 2026-12-31: 놓친 차례 변이를 잡는 테스트를 더해 다시 재고([실행 B](https://github.com/load28/tooday/actions/runs/52965734620)) 임시 커밋을 되돌렸다.
- 2026-12-31: 리뷰(R1)가 표의 둘째 줄에서 T400 칸만 다른 변이로 잰 것과, 같은 변이는 T400에서도 통과하는 것을 찾았다. `publish`를 `broadcast`에 합치고 세 코드를 같은 변이로 다시 쟀다(실행 C).
