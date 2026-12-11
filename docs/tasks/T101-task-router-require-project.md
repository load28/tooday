# T101 — 태스크 라우터의 프로젝트 소유 확인을 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/router.ts`의 `create`, `update`, `project` 세 프로시저가 같은 코드를 반복한다.
`projects.findById({ userId, id })`로 그 사용자의 프로젝트를 찾고, 없으면 `PROJECT_NOT_FOUND`를 던진다.
"이 사용자가 가진 프로젝트인가"라는 한 규칙이 세 곳에 흩어져 있어, 한 곳만 바뀌면 나머지와 어긋날 수 있다.

테스트도 이 규칙을 일부만 고정한다. `app.test.ts`는 남의 프로젝트로 `create`할 때 404인지만 보고 `appCode`는
보지 않는다. `update`로 남의 프로젝트로 옮기는 경우와 `task.project`로 남의 프로젝트를 조회하는 경우는 테스트가 없다.

## 작업 내용

- 라우터 팩토리 안에 로컬 헬퍼 `requireProject`를 둔다. auth 라우터의 `issueTokens`, `reauthenticate`와 같은
  패턴이다.

  ```ts
  const requireProject = async (input: { userId: string; id: string }): Promise<Project> => {
    const project = await projects.findById(input);
    if (!project) {
      throw new DomainError(DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND);
    }
    return project;
  };
  ```

- `create`는 `input.projectId !== null`일 때, `update`는 `typeof input.patch.projectId === 'string'`일 때
  `requireProject`를 부른다. `project`는 반환값을 그대로 쓴다.
- `app.test.ts`(인메모리)에 테스트를 더한다.
  - `update`로 태스크를 남의 프로젝트로 옮기면 404, `appCode`는 `PROJECT_NOT_FOUND`.
  - `task.project`로 남의 프로젝트를 조회하면 404, `appCode`는 `PROJECT_NOT_FOUND`.
  - 기존 `create` 테스트에 `appCode` 검사를 더한다.

바뀌지 않는 것:

- 세 프로시저의 응답과 에러는 전과 같다. 헬퍼는 같은 조회를 하고 같은 `DomainError`를 던진다.
- 에러 변환 경로도 같다. 헬퍼는 프로시저 안에서 불리고, 던진 에러는 미들웨어의 `next()` 결과로 전달되어
  `domainErrorMapper`가 전처럼 바꾼다.

근거:

- tRPC Middlewares: `next()`는 예외를 던지지 않고 `ok: false`와 에러를 담은 결과로 끝난다.
  https://trpc.io/docs/server/middlewares

## 완료 기준

- [x] `findById` 후 `PROJECT_NOT_FOUND`를 던지는 코드가 라우터에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 라우터에서도 통과한다
- [x] 헬퍼가 `TASK_NOT_FOUND`를 던지게 바꾸면 남의 프로젝트 테스트 3개가 실패한다
- [x] bff `tsc --noEmit`, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **Claude**: 주간 사용량은 15%라 30%보다 낮아요. 새 아키텍처 세션으로 11회차를 시작할게요.
>
> **Claude**: 11회차 아키텍처 세션이 T100, T101 설계를 시작했어요. 설계가 오면 PR마다 개발 세션을 새로 띄울게요.
>
> [중략]
>
> **Claude**: 11회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T100 (web):** 새 태스크·새 프로젝트 폼의 기본값에 붙은 `as` 캐스트를 지우고, 타입을 선언한 상수로 바꿔요. 필드를 빠뜨리면 컴파일 단계에서 바로 잡혀요.
> - **T101 (bff):** 태스크 라우터 세 곳에서 반복되던 "프로젝트 조회 후 없으면 PROJECT_NOT_FOUND" 코드를 `requireProject` 헬퍼 하나로 모아요. 남의 프로젝트에 접근하는 경우의 테스트도 더해요.
>
> **Claude**: 설계에 그대로 동의합니다. 바로 구현합니다.

## 작업 로그

- 2026-12-11: `requireProject` 헬퍼로 세 곳의 프로젝트 소유 확인을 모으고 테스트 2개를 더했다. 기존 `create`
  테스트에 `appCode` 검사를 더했다. 검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시
  클러스터와 Redis로 bff 전체 테스트 548개(실패 0)를 돌렸다. 새 테스트는 바꾸기 전 라우터에서도 통과했다.
  헬퍼가 `TASK_NOT_FOUND`를 던지게 바꾸면 남의 프로젝트 테스트 3개가 실패하는 것을 확인하고 되돌렸다.
