# T403 — 상세 화면의 제목 칸도 계약의 글자 수 상한을 따른다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

업무 제목을 받는 칸은 둘이다. 새 업무 화면은 계약의 상한을 칸에 건다(`apps/web/src/features/tasks/new-task-screen.tsx`의 `maxLength={TASK_TITLE_MAX_LENGTH}`). 상세 화면의 칸(`task-detail-screen.tsx`)에는 없었다.

그래서 상세에서는 201자 이상을 칠 수 있었고, 그 제목을 서버가 거절했다. 코드로 따라간 길:

1. 칸을 나가거나(`onBlur={commitTitle}`) 화면을 떠나면(T398의 `commitOnLeaving`) `renameTask`가 201자 제목을 보낸다. `commitTitle`이 거르는 것은 빈 제목뿐이다.
2. BFF는 `task.update`의 입력을 `updateTaskRequestSchema`로 검사한다. `patch.title`은 `storableTextSchema → trim → minLength(1) → maxLength(TASK_TITLE_MAX_LENGTH)`라(`packages/shared/src/task.ts`) 거절한다.
3. 웹은 "예상치 못한 오류"를 보이고 초안은 칸에 남는다. 화면을 떠나며 보낸 것이면 알림 없이 옛 제목으로 돌아간다.

같은 제목으로는 몇 번을 해도 저장되지 않았고, 사용자는 까닭을 알 수 없었다.

## 작업 내용

목적 하나: **상세의 제목 칸이 서버가 받는 길이까지만 입력을 받는다.**

상세 화면의 제목 칸에 `maxLength={TASK_TITLE_MAX_LENGTH}`를 건다. 상한은 `@tooday/shared`의 상수 하나이고, 서버 검사와 두 화면이 같은 값을 읽는다(`docs/conventions/type-safety.md`).

- HTML의 [`maxlength`](https://html.spec.whatwg.org/multipage/input.html#attr-input-maxlength)는 사용자가 고치는 값의 길이를 UTF-16 코드 단위로 센다. valibot의 `maxLength`도 문자열의 `length`로 센다. 칸은 앞뒤 공백까지 세고 서버는 `trim` 뒤에 세므로, 칸을 지나온 값은 서버의 길이 검사도 지난다.
- `maxlength`는 스크립트가 넣는 값(지금 제목을 보여 주는 `value`)은 자르지 않는다. 상한보다 긴 옛 제목이 있어도 그대로 보이고 줄이는 것만 된다. 그런 행이 있는지는 확인하지 않았다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| `commitTitle`에서 길이를 다시 보고 보내지 않기 | 보내지 않으면 저장되지 않은 것을 모른다. 알리려면 새 문구가 필요해 화면이 바뀐다 |
| 두 화면의 제목 칸을 한 부품으로 합치기 | 상세는 폼이 아니고 칸을 나갈 때 저장한다. 합치면 목적이 둘이 된다 |

## 확인한 것

jsdom은 `maxlength`로 입력을 막지 않고 저장소에 user-event가 없어, 테스트는 칸의 속성을 본다(`task-detail-screen.test.tsx`).

- 칸의 `maxLength`가 `TASK_TITLE_MAX_LENGTH`와 같다.
- 바꾸지 않을 쪽: 상한 길이(200자)의 제목은 그대로 한 번 보내고 저장된다.

변이는 상세 테스트 파일로 돌렸다([실행 53073564619](https://github.com/load28/tooday/actions/runs/53073564619), 작업 `mut`). 바꾸지 않은 코드에서는 49개가 모두 통과했다.

| 변이 | 결과 | 실패한 테스트 |
| --- | --- | --- |
| 상한을 지움 | 잡음 | 칸의 상한 |
| 상한 +1 | 잡음 | 칸의 상한 |
| 상한 -1 | 잡음 | 칸의 상한 |
| 상수 대신 숫자 200 | 통과 | 값이 같아 잡지 않아도 된다 |
| `commitTitle`이 199자 넘으면 보내지 않음 | 잡음 | 상한 길이의 제목 |
| `commitTitle`이 상한을 넘으면 보내지 않음 | 통과 | 칸을 지나온 제목과 동작이 같아 잡지 않아야 한다 |

같은 실행의 작업 `all`에서 웹 테스트 1,097개, typecheck, biome, lint:deps가 통과했다.

## 대가와 한계

- 한글을 조합하는 동안 브라우저가 상한을 잠시 넘기는 일이 있다. 조합이 끝날 때 자르는지는 브라우저마다 다르고, 넘긴 채 남으면 전처럼 서버가 거절한다. 재지 않았다.
- 붙여 넣은 글이 길면 브라우저가 상한에서 자른다. 새 업무 화면과 같다.
- Chrome·Safari·Firefox·휴대전화에서 재지 않았다.

## 완료 기준

- [x] 상세의 제목 칸이 `TASK_TITLE_MAX_LENGTH`를 상한으로 건다
- [x] 200자 제목은 전과 같이 저장된다
- [x] 변이를 테스트가 잡는다
- [x] 웹 테스트, typecheck, biome, lint:deps

## 대화 기록

> **사용자**(2027-01-01): 한회차 더해봐

> **Claude(아키텍처)**: T403 상세 화면의 제목 칸도 계약의 글자 수 상한을 따른다. [중략] 상세 화면의 제목 칸에 새 업무 화면과 같은 상한을 건다. [중략]

> **Claude(개발)**: 설계 동의합니다. main(18fcb60)에서 상세 제목 칸(134~150행)에 상한이 없고 새 업무 칸(138행)만 `TASK_TITLE_MAX_LENGTH`를 거는 것을 확인했습니다. 한 곳만 다르게 합니다: 테스트는 새 업무 화면을 함께 띄우지 않고 계약 상수와만 비교합니다(새 업무 화면 테스트 파일이 없고, 두 칸이 같은 상수를 읽으므로 상수 비교로 충분합니다). 바로 구현합니다.

## 작업 로그

- 2027-01-01: 칸에 상한을 걸고 테스트 둘을 더했다. 변이와 전체 검사는 다른 커밋의 임시 워크플로로 돌렸다.
