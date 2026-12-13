# T170 — 의존성 감사를 머지 기준(high)과 주간 감시 기준(moderate)으로 나눈다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`.github/workflows/security.yml`의 `audit` 잡은 PR·main 푸시·주간 cron·수동 실행 모두 `bun audit --prod --audit-level=high` 한 줄이다.
운영 의존성에 moderate 공지가 나와도 어디서도 실패하지 않는다. 저장소 Dependabot alerts는 꺼져 있어(설정은 저장소 주인 몫)
지금 moderate를 알려 주는 장치가 없다.

- 출처: 보안 검토 2차 "매주 감사는 high/critical만 실패, moderate는 조용히 통과", 45회차 다음 후보 1.
- `docs/security/incident-response.md` 3절 1단계도 "`bun audit --prod --audit-level=high`(CI `security.yml`과 같은 기준)"로 적는다.

## 작업 내용

- `security.yml` `Audit production dependencies` 단계: 실패 기준을 목적에 따라 둘로 나눈다.
  - 머지를 막는 기준(`pull_request`, main `push`): high 이상 — 지금과 같다.
  - 알리는 기준(`schedule`, `workflow_dispatch`): moderate 이상.
  - 식은 `run` 안에 직접 넣지 않고 `env.AUDIT_LEVEL`로 넘긴다(GitHub 보안 강화 문서의 권장 형태. 값은 상수 둘뿐이다).
  - 단계 위의 기존 주석 한 줄을 바뀐 동작에 맞게 고친다.
- `security.yml` `concurrency.group`: `security-${{ github.ref }}`에 `-${{ github.event_name }}`을 붙인다. 지금 그룹은 ref만 보고 `cancel-in-progress: true`라,
  main에서 도는 주간(moderate) 실행이 그 사이 main 푸시(high) 실행에 취소되면 그 주 moderate 검사가 한 번도 돌지 않고 알림도 없다(리뷰 지적).
  기준이 다른 실행끼리는 서로 취소하지 않고, 같은 ref·같은 이벤트끼리만 지금처럼 앞 실행을 취소한다.
  - 근거: GitHub 문서 Control the concurrency of workflows and jobs — 같은 그룹의 새 실행이 대기에 들어오면 `cancel-in-progress: true`일 때 진행 중인 실행을 취소한다.
    예약 실행은 기본 브랜치의 마지막 커밋에서 돌므로(Events that trigger workflows, `schedule`) main 푸시와 `github.ref`가 같다.
- `incident-response.md` 3절 1단계: 확인 명령을 `--audit-level=moderate`(주간 감시 기준)로 바꾸고, PR·main 푸시는 high 이상만 실패한다고 적는다.

기각한 대안

- PR에서도 moderate로 실패: 수정 버전이 없는 moderate가 나오면 모든 PR이 빨개져 머지가 멈추고, 풀려면 `--ignore=GHSA…` 예외 목록이 생긴다.
  실제 사례로 css-what 6.2.2 moderate 3건은 수정이 css-what 8.1.0(메이저)뿐이고 상류 `@vanilla-extract/css` 최신 1.21.3이 아직
  `css-what ^6.1.0`이다(지금은 개발 의존성이라 `--prod` 밖).
- main 푸시도 moderate: 머지 직후 그 PR과 무관한 공지로 main이 빨개지는 잡음이 생긴다. 공지는 주간 실행이 잡는다.

근거

- Bun 문서 bun audit: `--audit-level`은 그 심각도 이상만 보고하고, 적용 뒤 남은 취약점이 없으면 종료 코드 0, 있으면 1이다. `--prod`는 dependencies·optional·peer만 본다.
- GitHub 문서 Notifications for workflow runs: 예약 실행의 알림은 워크플로를 처음 만든 사용자(cron을 고친 사용자가 있으면 그 사용자)에게 간다.
- GitHub 문서 Events that trigger workflows: `github.event_name` 값 `schedule`, `workflow_dispatch`, `pull_request`, `push`.
  Expressions 문서: `cond && 'a' || 'b'` 삼항 형태.

바뀌지 않는 것: PR·main 푸시의 머지 기준(high), 같은 ref·같은 이벤트 실행끼리의 취소(PR 새 푸시가 앞 PR 실행을 취소하는 것 포함), `--prod` 범위, cron 시각, gitleaks 잡, `test.yml`, 개발 의존성(css-what) 처리.

## 확인 못 한 것

- 수동 실행: 이 환경의 GitHub 권한으로 `workflow_dispatch` 요청이 거부됐다(HTTP 403 "Resource not accessible by integration"). moderate 경로는 머지 뒤 첫 주간 실행이나 저장소 주인의 수동 실행에서 확인한다.
- 주간·수동 실행과 main 푸시 실행이 겹칠 때 서로 취소되지 않는 것은 실제 실행으로 재현하지 못했다(수동 실행 요청이 403으로 거부돼 두 실행을 겹치게 띄울 수 없다). GitHub 문서의 동시성 그룹 동작에 근거한다.

## 완료 기준

- [x] main 기준 `bun audit --prod --audit-level=moderate` 0건(이 변경으로 지금 빨개지는 실행이 없다)
- [x] PR 실행 로그에서 `AUDIT_LEVEL: high`
- [ ] 수동 실행(`workflow_dispatch`) 로그에서 `AUDIT_LEVEL: moderate`, 통과
- [ ] 머지 뒤 첫 주간 실행이 moderate 기준으로 돈다

## 대화 기록

> **사용자**: 두 회차만 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(46회차). Bun 문서 bun audit, GitHub 문서(Notifications for workflow runs, Events that trigger workflows, Expressions, Security hardening)를 확인했다.
- 2026-12-13: 구현. 로컬(bun 1.4.4) main 기준 `bun audit --prod --audit-level=moderate` exit 0(259개 0건), `--prod`를 뺀 `--audit-level=moderate`는 css-what moderate 3건으로 exit 1.
- 2026-12-13: 브랜치에서 `workflow_dispatch` 실행을 요청했으나 HTTP 403으로 거부됐다(위 확인 못 한 것).
- 2026-12-13: PR #181 Security 실행(Dependency audit) 로그에서 `AUDIT_LEVEL: high`, bun audit v1.4.5 0건(259개) 통과를 확인했다. Test 워크플로도 통과.
- 2026-12-13: 리뷰 반영. `concurrency.group`에 `github.event_name`을 붙여 주간·수동(moderate) 실행이 main 푸시(high) 실행에 취소되지 않게 했다.
