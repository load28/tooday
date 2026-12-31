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

## 웹 테스트의 무작위 값은 0.5다

`apps/web/vitest.setup.ts`가 웹 테스트의 `Math.random`을 0.5로 둔다(T340). 그래서 `fullJitterDelayMs`
(`apps/web/src/shared/backoff.ts`)로 정하는 지연은 상한의 절반이다. 델타의 첫 재시도는 1,500ms, SSE의 첫 재접속은 15초 뒤다.
결과가 이 지연에 달린 테스트는 그 시각을 단언한다. 1,499ms에는 아직이고 1ms 더 지나면 됐는지를 함께 본다.

- 다른 값이 필요한 테스트만 `vi.spyOn(Math, 'random')`으로 바꾸고 `vi.restoreAllMocks()`로 되돌린다. 되돌린 값도 0.5다.
- 설정 파일에서는 `vi.spyOn`을 쓰지 않는다. 테스트의 `vi.restoreAllMocks()`가 그것까지 걷어 내 진짜 무작위로 돌아간다.
- 라이브러리가 `Math.random`으로 만드는 값도 모두 같아진다. `@tanstack/history`가 이동마다 붙이는 키는 모두
  빈 문자열이라, 이동을 구별하지 못하고 키가 없는 것으로도 읽힌다. 스크롤 복원이나 브라우저 기록을 다시 만드는 동작(새로고침)을
  보는 테스트는 부를 때마다 다른 값을 넣는다. `crypto.randomUUID`는 그대로다.

테스트마다 고정하는 것은 잊어도 드러나지 않는다. T340 때 값을 정하지 않고 지연을 뽑은 테스트가 24개였고,
그 가운데 셋은 지연이 1ms보다 짧게 뽑히면 실패했다.

T165: `task-sync.test.ts`의 "첫 로드 이후 동기화 실패를 알리고 재시도가 성공하면 지운다"는
무작위 값을 정하지 않고 `vi.waitFor`를 써서, 첫 재시도 지연(0~3000ms 무작위)이 `vi.waitFor`가 앞당긴 시간보다 짧게 뽑힌
실행에서 원격 변경보다 재시도가 먼저 돌아 실패했다(60번에 1번꼴).

## 첫 날짜 형식은 테스트 앞에서 만든다

`apps/web/vitest.setup.ts`는 테스트 파일마다 먼저 한국어 날짜 형식(`Intl.DateTimeFormat`)을 하나 만든다(T402). Node는 처음 만들 때 로캘 데이터를 디스크에서 읽고, 그동안 프로세스가 통째로 멈춘다.
CI의 새 기계에서 1초쯤 걸린 적이 있다. 이 줄이 없으면 처음 형식을 만드는 테스트가 그 시간을 떠안는다. 화면을 기다리는 `findBy…`의 기본 제한은
[1초](https://testing-library.com/docs/dom-testing-library/api-async/)라서, 화면이 맞아도 실패한다.

- 설정 파일에서 앱의 모듈(`formatDateLabel`)을 가져오지 않는다. 설정 파일이 가져온 모듈은 [`vi.mock`으로 바뀌지 않는다](https://vitest.dev/api/vi.html#vi-mock).
- 1초 제한은 그대로다. 다른 까닭으로 1초를 넘게 멈추면 또 실패하므로, 제한을 늘리기 전에 무엇이 멈췄는지 본다.
