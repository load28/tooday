# T154 — 시한 테스트가 시한이 빠지면 멈추지 않고 제때 실패하게

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

시한(타임아웃)을 검사하는 bff 테스트가 `await expect(p).rejects...`로 거절을 기다린다. 호출처가 시한을 빼면 `p`는
끝나지 않는다. 이때 Bun의 `expect(끝나지 않는 promise).rejects`는 테스트 시한(기본 5000ms)을 무시하고 멈춘다.
실패해야 할 테스트가 실패하지 않고 CI job 시한까지 멈춘다. 37회차 #162 리뷰가 찾았다.

- 재현(Bun 1.4.4): `await expect(new Promise(() => {})).rejects.toThrow('x')`는 끝나지 않는다.
  `await new Promise(() => {})`는 5000ms에 시한 초과로 실패한다.
- Bun 문서 Runtime behavior(bun.com/docs/test/runtime-behavior): "Each test has a default timeout of 5000ms (5 seconds)."
- Bun 이슈 #49610: `.rejects`/`.resolves`가 끝나지 않는 promise에서 테스트 시한을 무시한다. PR #44833이 main에서 고쳤다.
- Bun 이슈 #45714(1.4.3·1.4.4) 제목: "bun:test: expect(promise).resolves blocks until the promise settles, and the test
  timeout never fires".
- `apps/bff/src/platform/db/postgres.test.ts`의 statement_timeout 검사는 `expect(...).rejects`에 await가 빠져 있어
  결과를 보지 않았다.
- PostgreSQL 16 문서 Appendix A: `57014 query_canceled`, `55P03 lock_not_available`.

## 작업 내용

- 새 파일 `apps/bff/src/platform/testing.ts`의 `rejectionOf(promise)`: 보통 await로 기다려 거절 사유를 돌려주고,
  성공하면 던진다. 보통 await는 테스트 시한을 지킨다.
- 시한 테스트 12곳(7개 파일)을 `expect(await rejectionOf(p))`로 바꾼다. 메시지에 시한 값이 있는 sse·cutoff·rate-limit은
  메시지를 시한 값까지 정확히 고정하고, 나머지는 오류 객체·클래스·reason·code를 고정한다.
- postgres statement_timeout 검사에 빠진 await를 넣고 `57014`와 메시지를 고정한다. lock_timeout 검사는 `55P03`.
- 시한과 무관하게 즉시 거절하는 `.rejects`는 바꾸지 않는다. 끝나지 않을 수 없어 멈출 일이 없다.

바뀌지 않는 것: 제품 코드, 테스트 수(634), 화면.

## 완료 기준

- [x] 호출처의 시한을 빼는 변이 6개가 고친 뒤 테스트 시한 안에 실패한다(base에서는 40초 상한까지 멈춤)
- [x] statement_timeout이 걸리지 않는 변이(`pg_sleep(0)`)에서 실패한다
- [x] typecheck / biome / lint:deps / bff 전체 테스트(PG·Redis 포함, skip 0)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 멈춘 회차를
> 계속해보자 멈추는건 내가 지시하겠음

## 작업 로그

- 2026-12-13: 아키텍처 설계(38회차). 초안 diff를 origin/main 7f5e1d5에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. typecheck·biome·lint:deps 통과, bff 634 pass / 0 fail(PG16·Redis 7).
  변이 7개를 40초 상한으로 돌려 base에서는 시한 변이 6개가 멈추고, 수정본에서는 7개 모두 테스트 시한 안에 실패함을 확인했다.
- 2026-12-13: 리뷰 반영. 바뀐 곳 수를 12곳으로, 끝나지 않는 promise를 막고 기다린다는 근거를 이슈 #45714 제목으로,
  메시지 고정 범위를 시한 값이 있는 3곳으로 고쳤다.
