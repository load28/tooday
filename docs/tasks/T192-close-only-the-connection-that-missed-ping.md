# T192 — PING 상한은 그 PING을 보낸 연결에만 작용한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/redis/heartbeat.ts`의 `doProbe`는 PING이 실패하면(상한 초과·오류) 조건 없이 `reopen()`으로 지금 연결을 닫고 다시 붙었다.
PING을 보낸 뒤 그 연결이 이미 끊겼는지, 다른 연결로 바뀌었는지는 보지 않았다. 같은 파일의 "끊겨 있던 연결은 connect가 실패해도 닫지 않는다
— 진행 중인 재연결을 끊지 않게" 원칙이 PING 쪽에는 빠져 있었다.

- 실측(57회차 아키텍처, main ceb60e4, Lua BUSY 14초 ×3): 구독 연결(`sync-subscribe`)은 BUSY 중 Bun이 연결을 닫고 기다리던 PING은 답 없이 남는다.
  브로커 점검이 그 사이 다시 붙이는데, 늦게 끝난 PING 상한이 그 연결을 닫아 3회 모두 `sync_broker_subscribe_failed`의 원인이 `Connection closed`로
  남았고(경보 권장 신호가 거짓 원인), 1회는 `sync_broker_resubscribed`가 두 줄 남았다. 분단(20초)에서도 같은 `Connection closed`가 남았다.
- Bun 1.4.4 연결 이벤트(57회차 아키텍처 실측): `onclose`는 직접 닫기·포기·구독 모드 오류에만 오고, 자동 재연결 중 끊김(서버 쪽 TCP 끊김,
  Redis 재시작)에는 오지 않는다. `onconnect`는 누가 붙였든 붙을 때마다 오고, `connect()`가 이행하기 전에 온다. 그래서 "연결이 바뀜" 신호는 `onconnect`뿐이다.
- 표준·사례: 이전 연결의 것이 새 연결에 섞이지 않게 연결 세대를 구분한다(RFC 9293 §3.4.1). ioredis는 이전 연결의 미완료 명령을 새 연결로 다시 보내거나
  오류로 끝내지, 그 실패로 새 연결을 닫지 않는다(README Auto-reconnect).

## 작업 내용

heartbeat가 PING 실패를 "지금 연결"이 아니라 "그 PING을 보낸 연결"에 돌린다.

```ts
let connection = 0;
client.onconnect = () => {
  connection += 1;
  onConnect?.();
};

async function doProbe(): Promise<void> {
  if (!client.connected && (await step('connect', () => client.connect())) !== 'answered') return;
  const sentOn = connection;
  const ping = await step('ping', () => client.ping());
  if (ping === 'answered') markRecovered();
  else if (ping === 'failed' && isStillOpen(sentOn)) await reopen();
}

function isStillOpen(sentOn: number): boolean {
  return client.connected && connection === sentOn;
}
```

- `onconnect`의 주인을 heartbeat 한 곳으로 옮긴다. 붙을 때마다 세대를 하나 올리고 옵션 `onConnect`를 부른다. `stop()`은 `client.onconnect = null`.
  `HeartbeatClient`에 `onconnect`를 더한다. 명령 연결(`client.ts`)은 지금도 원본 클라이언트를 넘기므로 바뀌지 않는다.
- 두 조건이 각각 막는 틈: `connected`만 보면 "기다리는 사이 다른 쪽이 새로 붙임"(세대 바뀜, 연결됨)을 못 가리고,
  세대만 보면 "끊긴 채 다른 쪽 connect가 진행 중"(세대 같음, 끊김)을 못 가린다.
- `sentOn`은 connect 단계 뒤에 읽는다(connect가 세대를 올린다).
- 멈춤 기록(`redis_connection_unresponsive`)은 그대로 남긴다. 닫지 않을 뿐, 다시 붙는 일은 Bun 자동 재연결·브로커 점검·다음 heartbeat 점검이 이어받는다.
- 브로커(`redis-sync-broker.ts`): `subscriber.onconnect =` 대입 두 곳(start·close)을 지우고 `startHeartbeat`의 `onConnect` 옵션으로 재구독을 받는다.
  close는 `heartbeat.stop()`이 `onconnect`를 비운다.
- 바꾸지 않는 것: 연결된 같은 연결의 PING 무응답·오류 → 닫고 다시 붙기(T184), connect 실패는 닫지 않음(T190), 로그 문구·횟수, 회복 판단(T190), 구독 생존 정의(T189).
- T190에서 고정한 "PING을 기다리는 사이 끊긴 채 상한이 지나도 닫고 다시 붙는다"(V11)는 뒤집는다. 상한 시점에 끊겨 있으면 명령 연결은 Bun 자동 재연결 중이고
  (close가 그것을 끊는다), 구독 연결은 브로커 점검·다음 heartbeat 점검이 붙인다. reopen이 얻는 것은 없고 진행 중인 connect를 끊는 경주만 만든다.

기각:
- `onclose`로 세대를 센다 — 자동 재연결 중 끊김에 오지 않아 "다른 쪽이 새로 붙임"을 못 가린다(실측).
- `onconnect`를 여러 구독자에게 나눠 주는 공용 등록부 — 주인이 heartbeat 하나로 충분하고 전역 상태가 생긴다.
- PING을 연결 닫힘과 경주시켜 일찍 끝내기 — 알아차림을 앞당기는 다른 목적이라 이번 PR 밖(다음 후보).

### 상태 × 사건 × 동작 (연결 하나)

| PING을 보낼 때 | 기다리는 사이 | 상한 시점 | main 동작 | T192 뒤 | 테스트 |
| --- | --- | --- | --- | --- | --- |
| 연결됨 | 변화 없음(무응답) | 같은 연결, 열림 | unresponsive, close, connect | 같음 | PING이 상한 안에 오지 않으면(바꾸지 않는 쪽) |
| 연결됨 | 오류 답(BUSY) | — | unresponsive, close, connect | 같음 | 연결된 채 PING이 오류로 답하면(바꾸지 않는 쪽) |
| 연결됨 | 끊김, 아무도 안 붙임(구독 모드 BUSY) | 끊긴 채 | unresponsive, close, connect | unresponsive만 → 다음 점검이 connect·PING | PING을 기다리는 사이 연결이 끊긴 채 상한이 지나면 |
| 연결됨 | 끊김 → 다른 쪽 connect 진행 중 | 끊긴 채(붙는 중) | close가 그 connect를 끊음 | close 없음, 그 connect 이행 | 끊기고 다른 쪽의 연결 시도가 진행 중이면 |
| 연결됨 | 끊김 → 다른 쪽이 새로 붙임 | 연결됨(새 세대) | 새 연결 close, connect | close 없음, 다음 점검이 새 연결에 PING | 다른 쪽이 새 연결을 붙였으면 |
| 연결됨 | 서버가 끊음(PING 바로 거절, 명령 연결) | 바로 실패, 끊김 | unresponsive, close, connect(자동 재연결 끊음) | unresponsive만, 자동 재연결이 이어받음 | 서버가 연결을 끊어 PING이 바로 거절되면 |
| 끊김 → connect 성공 → PING | 무응답, 같은 연결 | 같은 연결 | close, connect | 같음(sentOn은 connect 뒤) | 끊긴 연결이 다시 붙었는데 PING이 답하지 않으면(바꾸지 않는 쪽) |
| 연결됨 | 기다리는 중 stop | — | 결과 안 씀 | 같음 | 멈춘 뒤에는 기다리던 PING이 상한을 넘겨도(바꾸지 않는 쪽) |
| 브로커: 구독 모드 BUSY로 끊김 → 브로커 점검이 다시 붙여 구독 | — | 연결됨(새 세대) | 새 연결 close → 재구독 두 번 | close 없음, subscribe 한 번, resubscribed 한 줄 | 브로커 점검이 다시 붙여 구독하면 |
| 브로커: 끊김 → 브로커 connect 진행 중 | — | 붙는 중 | subscribe_failed(`Connection closed`) | subscribe_failed 없음, 구독 성공 | 브로커가 다시 붙이는 중에 PING 상한이 지나도 |
| 브로커: heartbeat가 다시 붙임 | — | — | onconnect → 재구독 | onConnect → 재구독 | PING이 상한 안에 오지 않으면 연결을 닫고 다시 붙어 구독을 다시 걸고(바꾸지 않는 쪽) |
| 붙을 때마다(점검의 connect, 상한 뒤 다시 붙기, 다른 쪽) | — | — | — | onConnect 호출 | 붙을 때마다 onConnect를 부른다 |
| heartbeat stop / 브로커 close 뒤 붙음 | — | — | 브로커가 onconnect 비움 | heartbeat가 비움, onConnect·재구독 없음 | 멈추면 onconnect를 비워, 닫은 뒤에는 구독 연결이 다시 붙어도 |

## 완료 기준

- [x] `grep -rn "onconnect" apps/bff/src --include=*.ts | grep -v test` → heartbeat.ts의 대입 두 줄(시작·stop)과 타입(`HeartbeatClient`, `SyncSubscriberClient`)·주석만, 브로커의 대입 없음
- [x] 상태표 행마다 테스트, main 코드로 새 테스트 8개 실패
- [x] 변이 M1~M9 각각 1개 이상 실패
- [x] 실측(main·T192, Lua BUSY 3회, 정지·반쯤 열림·분단·`DEBUG SLEEP 9` 각 1회)
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(57회차 H2). 개발 설계 동의.
- 2026-12-16: 구현. heartbeat가 `onconnect`를 맡아 연결 세대를 세고, PING 실패 때 `isStillOpen(sentOn)`일 때만 닫는다. 브로커는 `onConnect` 옵션으로 재구독을 받는다.
  테스트 더블: heartbeat `FakeClient`는 Bun처럼 connect 이행 전에 `onconnect`를 부르고, 닫으면 진행 중인 연결 시도도 `Connection closed`로 거절한다.
  밖에서 붙는 연결(`connectedByOther`)과 서버 쪽 끊김(`dropByServer('reject' | 'hang')`)을 더했다. 브로커 `FakeSubscriber`도 닫으면 진행 중인 연결 시도를 거절하고
  (57회차 실측: 분단 중 heartbeat가 닫으면 브로커의 connect가 `Connection closed`), 구독 모드 오류로 닫히는 경우(`dropBySubscribeModeError`)를 더했다.
  테스트 9개 추가(heartbeat 6, 브로커 3), T190의 V11 테스트("끊긴 채 상한이 지나도 닫고 다시 붙는다")는 뒤집었다.
- 2026-12-16: main 코드(`git show HEAD:…`)로 heartbeat·브로커 테스트를 돌리면 새 테스트 8개 실패(브로커 "닫은 뒤에는 … onconnect를 비운다"는 main도 브로커가 비워 통과 — 바꾸지 않는 쪽).
- 2026-12-16: 변이 9개 모두 1개 이상 실패(heartbeat·브로커 테스트 75개, Redis 통합 포함, 스크립트는 저장소 밖).

  | 변이 | 실패 수 | 잡은 테스트(예) |
  | --- | --- | --- |
  | M1 옛 동작(조건 없이 reopen) | 6 | 끊긴 채 상한, 다른 쪽이 새로 붙임, 다른 쪽 connect 진행 중, PING 바로 거절, 브로커 둘 |
  | M2 `client.connected`만 | 2 | 다른 쪽이 새로 붙임, 브로커 점검이 다시 붙여 구독 |
  | M3 세대 비교만 | 4 | 끊긴 채 상한, 다른 쪽 connect 진행 중, PING 바로 거절, 브로커가 다시 붙이는 중 |
  | M4 `sentOn`을 connect 단계 전에 읽음 | 5 | T190 "끊긴 연결이 다시 붙었는데 PING이 답하지 않으면" 등 |
  | M5 세대를 heartbeat 자신의 connect로만 셈 | 2 | 다른 쪽이 새로 붙임, 브로커 점검이 다시 붙여 구독 |
  | M6 브로커가 onConnect를 넘기지 않음 | 9 | 재연결 재구독(더블·Redis) |
  | M7 stop이 onconnect를 비우지 않음 | 2 | 멈추면 onconnect를 비워, 닫은 뒤에는 |
  | M8 브로커가 heartbeat 시작 뒤 `subscriber.onconnect =`로 덮어씀 | 1 | 브로커 점검이 다시 붙여 구독 |
  | M9 연결이 바뀐 경우 멈춤 로그도 생략 | 7 | 끊긴 채 상한 등의 unresponsive 기대 |

- 2026-12-16: 실측. 56회차 측정 도구(실제 `createRedisClient`(이름 cmd)와 실제 `createSyncBroker`를 얼릴 수 있는 TCP 프록시 뒤에 띄움,
  Bun 1.4.4, redis-server 7.0.15, 데이터 /tmp)에 `DEBUG SLEEP 9` 시나리오를 더해 main(ceb60e4)과 T192를 돌렸다. 구독 연결 줄만 보면:
  ```
  Lua 14초(4.3초 시작)
  main 1: 10.0 unresponsive · 10.0 subscribe_failed(Connection closed) · 20.0 recovered · 25.0 resubscribed · usable 25.5
  main 2: 10.0 unresponsive · 10.0 subscribe_failed(Connection closed) · 20.0 recovered · 25.0 resubscribed · usable 25.5
  main 3: 10.0 unresponsive · 10.0 subscribe_failed(Connection closed) · 20.0 resubscribed · 25.0 recovered · usable 20.5
  T192 1: 10.0 unresponsive · 20.0 recovered · 20.0 subscribe_failed(subscribe timeout) · 25.0 resubscribed · usable 25.5
  T192 2: 10.0 unresponsive · 15.0 subscribe_failed(BUSY) · 20.0 resubscribed · 25.0 recovered · usable 20.5
  T192 3: 10.0 unresponsive · 20.0 subscribe_failed(subscribe timeout) · 20.0 recovered · 20.0 resubscribed · usable 20.5
  ```
  T192에서는 `Connection closed`가 없고, 구독 실패의 원인은 BUSY 중에 건 SUBSCRIBE의 실제 결과(BUSY 오류 또는 subscribe timeout)다.
  resubscribed는 늘 한 줄이다(이번 main 3회는 두 줄이 나오지 않았고, 아키텍처 실측에서는 3회 중 1회 두 줄). 실제로 쓸 수 있게 된 시각은 두 코드가 같은 범위(20.5~25.5초)다.
  - 분단(4.3초부터 20초 모두 얼림): main 20.0 subscribe_failed(`Connection closed`), T192 20.0 subscribe_failed(`redis connect timeout`).
    구독 연결 회복은 main 30.0, T192 25.0초 — 56회차 교훈대로 25~35초 범위로 보며 차이로 보지 않는다.
  - 정지(5초 정지·25초 재시작), 반쯤 열림(4.3초 기존 연결만 얼림), `DEBUG SLEEP 9`(4.3초): 두 코드가 같은 줄·같은 시각
    (정지 15.0 unresponsive ×3·subscribe_failed(connect timeout) → 25.2 recovered ×3·resubscribed, 반쯤 열림 10.0 unresponsive ×2·resubscribed → 15.0 recovered ×2,
    DEBUG SLEEP 10.0 unresponsive(cmd ping, sync-publish connect, sync-subscribe ping) → 13.3 resubscribed·recovered(sync-publish) → 15.0 recovered(cmd, sync-subscribe)).
    긴 명령 동안 구독 연결은 열린 채라 세대가 바뀌지 않아 지금처럼 닫고 다시 붙는다.
- 2026-12-16: 문서. `docs/operations/deployment.md` 구독 연결·명령 연결 절에 "그 PING을 보낸 연결이 아직 열려 있을 때만 닫는다"와 구독 연결 BUSY 로그 순서를 실측대로,
  `docs/security/incident-response.md` `redis_connection_unresponsive` 행에 같은 조건.
- 2026-12-16: typecheck·biome check·lint:deps 통과. `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7.0.15): 790 pass / 0 skip / 0 fail.
- 2026-12-16: 리뷰 비차단 메모 반영. `deployment.md` 명령 연결 절에서 T192 문장이 원래의 "그 사이 그 연결의 명령은 …" 앞에 끼어 "그 사이"가 새 문장을 가리키는 것처럼 읽혀,
  T192 문장을 절 끝(T184 전 설명 뒤)으로 옮겼다. "그 사이"는 원래대로 "닫고 바로 새로 붙는다"까지의 멈춤 동안을 가리킨다. 코드·테스트는 그대로.
