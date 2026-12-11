# T102 — 업무 액션의 붙잡기·놓기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/src/entities/task/commands.ts`의 `update`, `createTask`, `createProject`, `deleteTask` 네 곳이 같은
코드를 반복한다. `const release = await deps.retain(); try { … } finally { release(); }`이다.

`retain`은 컬렉션 구독을 걸고 `pendingActions`를 늘린다. 돌려받은 `release`가 불리지 않으면 구독이 남고
`pendingActions`가 줄지 않아, 범위 밖 행 정리(`prune`)와 컬렉션 GC가 멈춘다. "액션이 끝나면 반드시 놓는다"는
한 규칙이 네 곳에 흩어져 있어, 한 곳만 바뀌면 나머지와 어긋날 수 있다.

기존 테스트는 성공으로 끝난 액션 뒤의 정리만 본다. 실패로 끝난 액션이 GC를 막지 않는지는 테스트가 없다.

## 작업 내용

- 팩토리 안 `send` 아래에 헬퍼 `whileRetained`를 둔다.

  ```ts
  async function whileRetained<T>(work: () => Promise<T>): Promise<T> {
    const release = await deps.retain();
    try {
      return await work();
    } finally {
      release();
    }
  }
  ```

- `update`는 `return whileRetained(async () => { … })`로 기존 본문을 감싼다.
- `createTask`, `createProject`, `deleteTask`는 `whileRetained(async () => { … })`를 돌려주는 화살표 함수로 바꾼다.
- `check()`는 각 본문 맨 앞에 그대로 둔다. 헬퍼는 붙잡고 놓는 일만 한다.
- `server-cache.test.ts`에 테스트 2개를 더한다. 기존 "진행 중 액션은 GC에 중단되지 않는다" 테스트와 같은
  방식이다(`gcTime` 100, 응답을 reject한 뒤 150ms가 지나면 `tasks.size`가 0).
  - 실패한 수정 액션도 끝나면 GC를 막지 않는다.
  - 실패한 생성 액션도 끝나면 GC를 막지 않는다.

바뀌지 않는 것:

- 네 액션의 결과와 에러는 전과 같다. 본문은 그대로 옮겼고, 붙잡는 시점과 놓는 시점도 같다.
- `try` 안에서 `await work()`로 본문이 끝나기를 기다린 뒤 `finally`에서 놓는다. `await` 없이 `return work()`로
  쓰면 본문이 끝나기 전에 놓게 된다.

근거:

- MDN try...catch: `finally`는 `try`가 어떻게 끝나든 실행되고, `try` 안의 `return`은 `finally`가 끝난 뒤 처리된다.
  https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/try...catch
- typescript-eslint return-await: `try` 안에서 Promise를 돌려줄 때는 `await`해야 `catch`·`finally`가 그 Promise의
  결과에 맞춰 동작한다. https://typescript-eslint.io/rules/return-await/

## 완료 기준

- [x] `deps.retain()`을 부르고 `release()`하는 코드가 `commands.ts`에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 코드에서도 통과한다
- [x] 헬퍼에서 `finally` 없이 놓으면 새 테스트 2개가 실패한다
- [x] 헬퍼에서 `await` 없이 `return work()`로 쓰면 기존 범위 밖 행 정리 테스트 2개가 실패한다
- [x] web `tsc --noEmit`, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **Claude**: 주간 사용량이 17%라 새 아키텍처 세션으로 12회차를 시작할게요.
>
> **Claude**: 12회차 아키텍처 세션이 T102, T103 설계를 시작했어요. 설계가 오면 개발 세션을 새로 띄울게요.
>
> **Claude**: 12회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T102 (web):** 업무 액션 네 곳의 "붙잡고, 끝나면 반드시 놓기" 코드를 `whileRetained` 헬퍼 하나로 모아요. 실패한 액션이 GC를 막지 않는지 보는 테스트도 더해요.
> - **T103 (bff):** 비밀번호 변경, 전체 로그아웃, 계정 삭제 세 곳에서 반복되던 "세션 전부 폐기 + SSE 끊기"를 `revokeAllSessions` 헬퍼 하나로 모아요. Redis 없는 경우의 SSE 끊김 테스트도 더해요.
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.

## 작업 로그

- 2026-12-11: `whileRetained` 헬퍼로 네 업무 액션의 붙잡기·놓기를 모으고 테스트 2개를 더했다. 검증: web
  `tsc --noEmit`, `biome check`, `lint:deps` 통과, web 테스트 19개 파일 143개 통과. 새 테스트는 바꾸기 전
  `commands.ts`에서도 통과했다. 헬퍼에서 `finally` 없이 놓으면 새 테스트 2개가, `await` 없이 `return work()`로
  쓰면 기존 범위 밖 행 정리 테스트 2개가 실패하는 것을 확인하고 되돌렸다.
- 2026-12-11: 아키텍처 대조 의견을 받아 배경의 기존 테스트 설명을 고쳤다. 기존 테스트는 진행 중 액션만이 아니라
  성공으로 끝난 액션 뒤의 정리(GC, 범위 밖 행 정리)도 본다.
