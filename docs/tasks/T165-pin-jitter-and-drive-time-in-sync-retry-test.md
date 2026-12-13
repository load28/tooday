# T165 — 동기화 재시도 테스트가 무작위 재시도 지연 때문에 드물게 실패하지 않게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`apps/web/src/entities/task/server-cache.test.ts`의 "첫 로드 이후 동기화 실패를 알리고 재시도가 성공하면 지운다"가
같은 코드에서 드물게 실패한다(41회차 측정: 파일 60번 실행에 1번). 이 테스트는 가짜 타이머를 켠 채 `vi.waitFor`로 실패 알림을
기다리고, `Math.random`을 고정하지 않는다.

- vitest 5.1.2 `vi.waitFor`는 가짜 타이머가 켜져 있으면 확인할 때마다 `vi.advanceTimersByTime(interval)`(기본 50ms)을 부른다
  (공식 문서 https://vitest.dev/api/vi.html#vi-waitfor, 설치본 `vitest/dist/chunks/index.D5jWOaqm.js` 7002행).
- 첫 재시도 지연은 `fullJitterDelayMs(0, { baseMs: 3000, capMs: 30000 })` = `Math.random() * 3000`
  (`apps/web/src/shared/backoff.ts`, `server-cache.ts`의 `scheduleRetry`).
- 지연이 `vi.waitFor`가 앞당긴 시간보다 짧게 뽑히면 재시도가 `vi.waitFor` 안에서 돌아 성공한다. 그 뒤의 `remote.change`를 가져올
  pull이 없어 제목이 '회의'로 남고 마지막 단언이 실패한다.
- 재현: 이 테스트에 `Math.random`을 0.005(지연 15ms)로 고정하면 3번 모두 `expected '회의' to be '복구 후 제목'`로 실패한다.

웹 테스트 중 가짜 타이머와 `vi.waitFor`를 한 테스트에서 같이 쓰는 것은 이 테스트 하나다(`vi.waitFor`를 쓰는 5개 파일 전수 확인).

## 작업 내용

- 그 테스트만 고친다.
  - `vi.spyOn(Math, 'random').mockReturnValue(0.5)`로 첫 재시도 지연을 1500ms로 고정한다.
  - `vi.waitFor` 대신 `vi.advanceTimersByTimeAsync(1499)`로 재시도 직전까지 움직이고, 실패 알림·`changes` 1번·제목 '회의'를 단언한다.
  - `remote.change` 뒤 `vi.advanceTimersByTimeAsync(1)`로 재시도 시각에 닿게 하고, `changes` 2번·오류 없음·새 제목을 단언한다.
- 재발을 막는 규칙을 `docs/conventions/test-time.md`(새)에 쓰고 `CLAUDE.md` 컨벤션 인덱스에 한 줄 등록한다.
  - 가짜 타이머 테스트는 `vi.waitFor`를 쓰지 않고, `vi.advanceTimersByTimeAsync(ms)`나 `vi.advanceTimersToNextTimerAsync()`처럼
    흐르는 시간을 테스트가 정하는 API로 시간을 움직인다.
  - `Math.random`으로 정하는 지연의 길이에 결과가 달린 테스트는 `vi.spyOn(Math, 'random')`으로 고정하고 그 값의 시각을 단언한다.

기각한 대안: `vi.waitFor`를 남기고 `Math.random`만 고정하기. 몇 ms가 흘렀는지는 여전히 `vi.waitFor`의 확인 횟수가 정해,
재시도 직전 상태(실패 알림이 남아 있고 `changes`가 1번)를 단언할 수 없다.

바뀌지 않는 것: `server-cache.ts` 등 앱 코드, 재시도 간격(base 3000·cap 30000·풀 지터), 다른 테스트, 화면.

## 완료 기준

- [x] 수정 뒤 `server-cache.test.ts`를 60번 실행해 0번 실패한다
- [x] `server-cache.ts` 변이 5개(실패 알림 안 씀, 성공이 알림 안 지움, 재시도 예약 안 함, 재시도가 pull 안 함, 지터 없이 상한 지연)가 각각 이 테스트를 실패시킨다
- [x] 고정 값을 바꾸거나(0.3·0.005·0.9) 고정을 빼면 이 테스트가 실패한다
- [x] web 전체 테스트·typecheck, `biome check` 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 멈춘 회차를
> 계속해보자 멈추는건 내가 지시하겠음
>
> [중략]
>
> **사용자**: 회차를 2개만 더 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(43회차). 41회차 "다음 후보"의 흔들리는 웹 테스트를 원인까지 확인하고 초안 diff를 남겼다.
- 2026-12-13: 재현. main 0f43fff에서 이 테스트에 `Math.random` 0.005를 고정하면 3번 모두 `expected '회의' to be '복구 후 제목'`로 실패했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. 수정한 테스트 1 pass.
- 2026-12-13: 변이. `server-cache.ts`를 하나씩 바꿔 `-t`로 이 테스트만 돌렸다. 실패 알림 안 씀, 성공이 알림 안 지움, 재시도 예약 안 함,
  재시도가 pull 안 함, 지터 없이 상한 지연(3000ms) 5개 모두 1 fail. 테스트 쪽에서 고정 값을 0.3·0.005·0.9로 바꾸면 각각 1 fail,
  고정을 빼면 20번 중 20번 fail(통과 구간이 1499~1500ms뿐이라 "대체로 통과하는 테스트"로 돌아가지 않는다).
- 2026-12-13: 검증. `server-cache.test.ts` 60번 실행 0 fail(매번 53 pass). web 전체 25 파일 189 pass, typecheck, `biome check` 통과.
- 2026-12-13: 리뷰 반영. `task-events.test.ts`의 `failLatestAndWait`가 가짜 타이머에서 `vi.advanceTimersToNextTimerAsync()`를 정상적으로 쓰므로,
  규칙 문장(test-time.md, CLAUDE.md 인덱스, 이 문서)을 금지 대상 `vi.waitFor` 하나로 맞췄다.
