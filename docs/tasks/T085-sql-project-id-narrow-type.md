# T085 — 프로젝트별 태스크 집계의 project_id 캐스트를 쿼리 선언으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/sql.ts`의 `countsByProject`는
`.where('project_id', 'is not', null)`로 프로젝트 없는 태스크를 걸러 낸 뒤, 결과를 옮길 때
`row.project_id as string`으로 null을 지웠다. Kysely는 `where(..., 'is not', null)`만으로 결과 타입을
좁히지 않기 때문이다. 그래서 반환 타입의 정확성이 다른 줄의 where 조건에 묶인 무검증 단언으로
남아 있었다(T021 6번).

Kysely 0.29.9 `SelectQueryBuilder.$narrowType` 문서는 바로 이 경우를 예로 들어
`where('nullable_column', 'is not', null)` 뒤에 `$narrowType<{ nullable_column: NotNull }>()`를 쓰라고
안내한다.

## 작업 내용

- `countsByProject` 쿼리의 `.groupBy('project_id')` 뒤에 `.$narrowType<{ project_id: NotNull }>()`를 둔다.
  null이 아니라는 선언이 걸러 내는 where 조건과 같은 쿼리에 놓인다.
- `NotNull`은 기존 `import type { Kysely, Transaction } from 'kysely'`에 합친다.
- 결과 매핑의 `row.project_id as string` 캐스트를 지운다.
- SQL, where 조건, 반환값, count 정규화, 기존 주석은 그대로 둔다. T021 3번(`update()`의 수동 매핑)은
  이 태스크 범위가 아니다.
- T021 문서의 6번을 해결로 표시한다.

## 완료 기준

- [x] `countsByProject`에 `as string` 캐스트가 없다
- [x] `$narrowType`을 빼면 반환 타입이 `string | null`이 되어 컴파일 오류가 난다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과
- [x] CI PostgreSQL의 기존 `countsByProject` 테스트(프로젝트 없는 태스크·삭제된 태스크 제외) 통과

## 대화 기록

> **사용자**: 다음 작업들도 바로 시작해보자
>
> **Claude**: T085 설계에 동의합니다.
>
> - **Kysely 근거:** 설치된 0.29.9의 `$narrowType` 설명에 `where('x', 'is not', null)` 뒤에 `$narrowType<{ x: NotNull }>()`를 쓰는 예시가 그대로 있고, `NotNull`은 패키지 루트에서 타입으로 공개됩니다.
> - **최신 main(ef649c7)에서 실험:** 설계대로 바꾸면 bff `tsc --noEmit`와 `biome check`가 통과합니다. `$narrowType`만 빼면 반환 타입이 `string | null`이 되어 컴파일 오류가 나므로, 캐스트 없이 쿼리 선언이 타입을 보장한다는 것도 확인했습니다.
> - **T021:** 6번 항목은 지금 sql.ts:227을 가리키고 있어 이번 변경으로 해결 표시하면 됩니다. 3번은 건드리지 않습니다.
>
> 합의를 확인해 주시면 구현하겠습니다.

## 작업 로그

- 2026-12-11: `countsByProject`에 `$narrowType<{ project_id: NotNull }>()`를 두고 캐스트를 지웠다.
  `$narrowType`을 뺀 상태에서 반환 타입 컴파일 오류를 확인했고, typecheck·check·lint:deps가 통과했다.
