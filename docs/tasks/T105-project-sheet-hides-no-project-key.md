# T105 — '프로젝트 없음' 키를 task-fields 안에 가두기

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/web/src/features/tasks/task-fields.tsx`는 프로젝트 선택 시트의 '없음' 옵션 키 `NO_PROJECT_KEY`(`'__none__'`)와
옵션 목록을 만드는 `useProjectOptions`를 export한다. 새 태스크 화면(`new-task-screen.tsx`)과 태스크 상세
화면(`task-detail-screen.tsx`)은 둘 다 이 두 이름을 가져와 `OptionSheet`에 넘기고, projectId를 시트 키로 바꾸는
식(`projectId ?? NO_PROJECT_KEY`)과 시트 키를 projectId로 되돌리는 식(`key === NO_PROJECT_KEY ? null : key`)을 각자
쓴다. 시트 안에서만 쓰는 키 표현이 두 화면까지 새어 나와 있어, 한 화면에서 한쪽 식만 틀려도 다른 화면과 어긋날
수 있다.

## 작업 내용

- `task-fields.tsx`에 `ProjectSheet`를 둔다. props는 `open`, `onClose`, `title`, `projects`,
  `projectId: string | null`, `onSelect(projectId: string | null)`, `action?`이다. `ProjectSheet`는 두 화면이 하던
  것과 같은 식으로 `OptionSheet`에 옵션, `selectedKey`, `onSelect`, `action`을 넘긴다.
- `NO_PROJECT_KEY`와 `useProjectOptions`의 export를 빼서 `task-fields.tsx` 안에만 둔다.
- 두 화면은 `OptionSheet` 대신 `ProjectSheet`를 쓰고 projectId와 null만 다룬다. 상태 선택 시트는 그대로
  `OptionSheet`를 쓴다.
- 새 `task-fields.test.tsx`에 테스트 3개를 더한다.
  - projectId가 null이면 '없음'에 체크되고, 고른 값이 `'p2'`, `null`로 돌아온다.
  - projectId가 `'p1'`이면 그 프로젝트에 체크된다.
  - 보조 액션(새 프로젝트 만들기)이 그대로 전달된다.

바뀌지 않는 것:

- 시트에 보이는 옵션, 체크 표시, 고른 뒤 화면이 하는 일(폼 값 설정, 프로젝트 이동 요청, 시트 닫기)은 전과 같다.

근거:

- React 문서, Thinking in React, Step 1: "a component should ideally only be concerned with one thing".
  https://react.dev/learn/thinking-in-react

한계:

- main에는 `ProjectSheet`가 없어서 새 테스트를 바꾸기 전 코드에서 돌려볼 수 없다.
- 두 화면에는 테스트가 없다. 그래서 화면 쪽 배선 실수, 예를 들어 새 태스크 화면에서 `action`을 빠뜨리는 실수는
  지금 테스트가 잡지 못한다.

## 완료 기준

- [x] `NO_PROJECT_KEY`와 `useProjectOptions`를 `task-fields.tsx` 밖에서 쓰지 않는다
- [x] 되돌리는 식 제거, `selectedKey` 오류, `action` 누락을 각각 넣으면 새 테스트가 1개씩 실패한다
- [x] web `tsc --noEmit`, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **Claude**: 13회차 설계가 끝났습니다. T104와 T105는 겹치는 파일이 `docs/tasks/index.md` 행뿐이고 서로 의존하지 않아 동시에 개발할 수 있습니다. 행 순서는 T104, T105입니다.
>
> [중략]
>
> **T105 (web): '프로젝트 없음' 키를 task-fields 안에 가두기**
> - **문제:** 새 태스크·태스크 상세 두 화면이 `NO_PROJECT_KEY`를 가져와 시트 키로 바꾸는 식(`projectId ?? NO_PROJECT_KEY`)과 되돌리는 식(`key === NO_PROJECT_KEY ? null : key`)을 각자 씁니다. 시트의 내부 표현이 화면까지 새어 나와 있는 상태입니다.
> - **변경:** `task-fields.tsx`에 `ProjectSheet`를 만듭니다. props는 `open`, `onClose`, `title`, `projects`, `projectId: string | null`, `onSelect(projectId: string | null)`, `action?`입니다. `ProjectSheet`는 지금과 같은 식으로 `OptionSheet`에 넘깁니다. `NO_PROJECT_KEY`와 `useProjectOptions`는 export를 빼서 모듈 안에만 둡니다. 두 화면은 projectId와 null만 다룹니다.
> - **파일:** `task-fields.tsx`, `task-detail-screen.tsx`, `new-task-screen.tsx`, 새 `task-fields.test.tsx`
> - **동작이 같다는 근거:** 새 테스트 3건이 있습니다.
>   - projectId가 null이면 '없음'에 체크되고, 고른 값이 `'p2'`, `null`로 돌아옵니다.
>   - projectId가 `'p1'`이면 그 프로젝트에 체크됩니다.
>   - 보조 액션(새 프로젝트 만들기)이 그대로 전달됩니다.
>   - 되돌리는 식 제거, `selectedKey` 오류, action 누락 변이는 각각 테스트 1건씩 실패시켰습니다.
> - **한계:** main에는 `ProjectSheet`가 없어서 새 테스트를 main에 돌려볼 수 없습니다. 두 화면에도 지금 테스트가 없습니다. 그래서 화면 쪽 배선, 예를 들어 새 태스크 화면에서 action을 빠뜨리는 실수는 지금 테스트가 잡지 못합니다.
> - **검증:** web tsc 0, biome 통과(새 태스크 화면 import가 한 줄로 포맷됨), vitest 20 files 146 pass
> - **공식 근거:** React 문서 Thinking in React Step 1, "a component should ideally only be concerned with one thing"
>
> [중략]
>
> **Claude**: T105 PR #113을 열었고, CI 4개가 모두 통과했습니다. 지금은 리뷰를 기다리고 있습니다.
>
> - **구현:** 설계와 이견이 없어 그대로 구현했습니다. 코드와 테스트는 아키텍처 세션의 실험 diff, 테스트 원본과 같습니다. [중략]
>
> [중략]

## 작업 로그

- 2026-12-11: `ProjectSheet`를 만들고 두 화면이 쓰게 했으며, `NO_PROJECT_KEY`와 `useProjectOptions`의 export를 뺐다.
  테스트 3개를 더했다. 검증: web `tsc --noEmit`, `biome check`, `lint:deps` 통과, web 전체 테스트 20 files 146개 통과.
  되돌리는 식 제거, `selectedKey` 오류, `action` 누락을 각각 넣으면 새 테스트가 1개씩 실패하는 것을 확인하고 되돌렸다.
