# T079 — web이 bff 내부 모듈을 import 하지 못하게 의존 규칙으로 막기

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/tsconfig.json`에 `"@bff/*": ["../bff/src/*"]` 별칭이 있어 web 코드가
`@bff/modules/...` 같은 bff 내부 모듈을 import 할 수 있다. `.dependency-cruiser.cjs`에는 web→bff
내부를 막는 규칙이 없다. 지금은 쓰는 곳이 없지만, 계약(`packages/shared`와 `@tooday/bff`의
`AppRouter` 타입)을 우회하는 열린 문이다(T021 5번 항목).

## 작업 내용

`.dependency-cruiser.cjs`에 `web-only-bff-entry` 규칙을 추가한다. `apps/web/`에서 `apps/bff/`로 가는
의존 중 패키지 진입점 `apps/bff/src/index.ts`(`@tooday/bff`가 가리키는 곳) 외에는 모두 오류로 막는다.
기존 `bff-cannot-import-web`과 같은 경계 규칙 형식이다.

- 기각: 별칭 제거 — web의 `tsc`가 `@tooday/bff`(→ `apps/bff/src/index.ts`)를 따라 bff 소스까지
  타입체크하는데, 그 bff 소스가 `@bff/*` 별칭으로 import 한다. 별칭을 빼면 web 타입체크가
  `TS2307: Cannot find module '@bff/app'` 등 26건으로 깨진다. 별칭은 bff 소스 해석에 필요하고,
  web 코드가 그것을 쓰지 못하게 하는 것은 의존 규칙의 몫이다.

## 완료 기준

- [x] web 코드가 bff 내부 모듈(`@bff/*` 또는 상대 경로)을 import 하면 `bun run lint:deps`가 실패한다
- [x] 기존 `@tooday/bff` 진입점 import(`apps/web/src/app/trpc.ts`)는 통과한다
- [x] `bun run lint:deps` / `bun run check` / `bun run typecheck` 통과

## 대화 기록

> **사용자**: 4시간 간격으로 리팩토링을 두개씩 하자. 각 피알의 범위가 너무 커서는 안되며 큰 리팩토링을 할때에는 작업을 나누어서 각 피알이 작게 되도록 하자 피알은 그 리팩토링 목적이 각각 하나만 존재해야함
>
> **사용자**: 머지까지 해야됨 다만 피알마다 다른 에이전트가 리뷰를 해야함 리뷰와 개발 원칙은 문제는 언제나 구조적으로 해결해야함 임시적으로 해결이 아닌 구조적 근본적해결을 해야하고 예외 케이스를 추가하는 형태가 아님 그리고 함수형이되 사람이 읽기에 너무 과하지않아야하며 인지부하를 고려해야함 에이전트가 코드를 고치고 수정하고 읽지만 언제나 중간에 사람이 개입해서 직접 보았을때 파악이 가능하도록 사람을 고려해서 코드가 작성되어야함 에이전트만 코드를 읽는것이 아닌 사람이 이해하는것도 필요함. 이건 절대적이며 불변적임 이것들을 개발과 리뷰에 반영하자 그리고 리뷰가 통거ㅏ하면 자동머지까지하자
>
> **사용자**: 리뷰는 반드시 피알코멘트로 결과와 과정을 달아야함
>
> **사용자**: 다음 작업도 이번엔 바로 진행해보자

## 작업 로그

- 2026-12-11: `web-only-bff-entry` 규칙 추가. 검증: web 파일에 `@bff/app` import를 임시로 넣으면 `error web-only-bff-entry: apps/web/src/app/trpc.ts → apps/bff/src/app.ts`로 실패하고, 기존 `@tooday/bff` import는 `apps/bff/src/index.ts`로 해석돼 통과함을 확인(임시 변경은 되돌림). lint:deps·check·typecheck 통과.
