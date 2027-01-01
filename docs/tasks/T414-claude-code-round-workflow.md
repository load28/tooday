# T414 — 회차 작업 지침을 로컬 Claude Code가 따르는 파일로 둔다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

개선 회차의 원칙과 절차(설계 → 개발 → 리뷰 → 머지, 후보 선정 기준, 보고 규칙)가 저장소 밖에만 있었다.
로컬 Claude Code가 같은 절차로 회차를 돌릴 수 있게 저장소에 둔다.

## 작업 내용

- `docs/claude-code-workflow.md`: 원칙, 회차 구성과 흐름, 코디네이터·개발·리뷰·아키텍처 규칙, 후보 선정, 보고, 회차 기록.
- `.claude/agents/architect.md`, `developer.md`, `reviewer.md`: 역할별 서브에이전트. 서브에이전트는 호출마다 빈
  컨텍스트에서 시작하므로([Subagents](https://code.claude.com/docs/en/sub-agents)) 리뷰가 개발과 분리된다.
  developer와 reviewer는 `isolation: worktree`로 PR마다 따로 작업해 동시에 진행해도 겹치지 않는다. 역할이 섞이지
  않게 세 에이전트 모두 `Agent` 도구를 막는다.
- `.claude/skills/round/SKILL.md`: `/round [회차 수]`. 메인 세션이 코디네이터가 된다
  ([Skills](https://code.claude.com/docs/en/skills)). 사람이 시작하는 절차라 `disable-model-invocation: true`.
- `.claude/settings.json`: `attribution`의 `commit`·`pr`을 빈 문자열, `sessionUrl`을 `false`로 둬 커밋과 PR에
  AI attribution이 붙지 않게 한다([Settings reference](https://code.claude.com/docs/en/settings-reference#attribution)).
  `attribution: false`는 v2.1.281 이상만 읽으므로 이전 버전도 읽는 형태를 쓴다.
- `.claude/round-notes.md`는 회차 기록이라 git에 올리지 않는다(`.gitignore`).
- `CLAUDE.md` 인덱스에 한 줄을 더한다.

## 완료 기준

- [x] 지침 문서와 서브에이전트·스킬·설정 파일이 공식 문서의 형식(YAML frontmatter, 필드 이름)을 따른다.
- [x] PR CI가 모두 초록이다.

## 대화 기록

> **사용자**: 너가 개발할때 쓰는 지침을 문서로 만들어봐라
>
> **Claude**: [tooday 개발 지침](https://claude.ai/artifact/HrqrQzQHQESqDhGCWU3idH) 문서를 만들었습니다. 탭 5개로 나눴습니다. 원칙·흐름·보고, 개발, 리뷰·머지, 후보 선정, 저장소 규약입니다.
>
> 규칙마다 출처를 붙였습니다. 출처는 사용자 원문과 날짜, 또는 파일 경로입니다. 고치지 않은 보안 문제의 재현 내용, 비밀값, AI attribution 문구는 넣지 않았습니다. 저장소에는 커밋하지 않았습니다. 문서를 바로 고치거나 댓글을 남기시면 반영하겠습니다.
>
> **사용자**: 이 문서를 로컬 클로드 코드에게 시킬 형태로 맞게 변경해서 닷 ㅣ작성해달라
>
> **사용자**: 그리고 문서를 만들어서 메인에 머지를 해달라

## 작업 로그

- 2027-01-01: 지침 문서, 서브에이전트 셋, `/round` 스킬, 공유 설정을 더했다. Claude Code 공식 문서(Subagents,
  Skills, Settings reference)로 파일 위치와 frontmatter 필드를 확인했다. `.claude/settings.json`은 JSON 파싱으로 확인했다.
