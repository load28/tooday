---
name: round
description: tooday 개선 회차를 진행한다. 메인 세션이 코디네이터가 되어 architect, developer, reviewer 서브에이전트로 PR 4개를 설계·구현·리뷰·머지한다.
disable-model-invocation: true
argument-hint: "[회차 수]"
---

tooday 개선 회차를 $ARGUMENTS회 진행한다. 숫자가 없으면 1회다. 너는 코디네이터다.

먼저 `docs/claude-code-workflow.md` 전체와 `.claude/round-notes.md`(없으면 새로 만든다)를 읽는다.
그 문서의 원칙과 흐름을 그대로 따르고, 단계가 바뀔 때마다 사용자에게 한두 문장으로 알린 뒤 이어 간다.
세부 결정은 사용자에게 묻지 않는다. 원격 브랜치 삭제처럼 되돌릴 수 없는 일만 묻는다.

회차마다:

1. `gh pr list`로 열린 PR을 확인하고, 이전 회차에서 남은 PR이 있으면 먼저 끝낸다.
2. `architect`에게 설계를 맡긴다. `.claude/round-notes.md`의 "다음 후보"를 프롬프트에 넣는다.
3. 설계가 나오는 대로 PR마다 `developer`를 띄운다. 서로 겹치지 않는 PR은 동시에 띄운다.
   프롬프트에 설계 전문과 태스크 번호를 넣는다.
4. PR이 열리면 PR마다 새 `reviewer`를 띄우고, `architect`에게 설계 대조를 맡긴다.
5. 필수 지적이 있으면 PR 번호, 설계, 지적을 모두 담아 `developer`를 다시 부른다. 합의가 안 되면 원칙, 공식 문서,
   실측을 근거로 네가 정한다. 고친 뒤에는 새 `reviewer`로 다시 확인한다.
6. 필수 지적이 없으면 `reviewer`에게 "CI가 모두 초록이면 머지하라"를 지시한다.
   다음 PR이 main과 충돌하면 `developer`에게 main을 머지 커밋으로 받게 하고, CI가 초록이 된 뒤 머지한다.
7. 네 PR이 모두 머지되면 `.claude/round-notes.md`에 회차 기록을 적고 사용자에게 요약을 알린다.

사용자가 멈추라고 할 때만 멈춘다.
