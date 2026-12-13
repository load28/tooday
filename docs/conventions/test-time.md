# 시간에 기대는 테스트 (vitest)

웹·design-guide의 vitest 테스트에서 타이머와 무작위 지연을 다루는 규칙이다.
같은 코드에서 실행마다 결과가 달라지는 테스트는 CI 실패를 "다시 돌리면 되는 것"으로 만들어
진짜 회귀를 가린다. 시간과 무작위 값은 테스트가 정한다.

## 가짜 타이머에서는 시간을 직접 움직인다

`vi.useFakeTimers()`를 쓰는 테스트는 `vi.waitFor`를 쓰지 않고, `vi.advanceTimersByTimeAsync(ms)`나
`vi.advanceTimersToNextTimerAsync()`처럼 흐르는 시간을 테스트가 정하는 API로 시간을 움직인다.
가짜 타이머가 켜져 있으면 `vi.waitFor`는 확인할 때마다 `vi.advanceTimersByTime(interval)`(기본 50ms)을 불러
타이머를 앞당긴다
([vi.waitFor](https://vitest.dev/api/vi.html#vi-waitfor)). 그래서 기다리는 동안 몇 ms가 흘렀는지,
그 사이 재시도·만료 타이머가 돌았는지를 테스트가 정하지 못한다.

## 무작위 지연은 값을 고정한다

`fullJitterDelayMs`(`apps/web/src/shared/backoff.ts`)처럼 `Math.random`으로 정하는 지연의 길이에
결과가 달린 테스트는 `vi.spyOn(Math, 'random')`으로 값을 고정하고, 그 값에서 나오는 시각을 그대로 단언한다.
고정하지 않으면 지연이 실행마다 0부터 상한 사이에서 바뀐다.

T165: `server-cache.test.ts`의 "첫 로드 이후 동기화 실패를 알리고 재시도가 성공하면 지운다"는
두 규칙을 모두 어겨, 첫 재시도 지연(0~3000ms 무작위)이 `vi.waitFor`가 앞당긴 시간보다 짧게 뽑힌
실행에서 원격 변경보다 재시도가 먼저 돌아 실패했다(60번에 1번꼴).
