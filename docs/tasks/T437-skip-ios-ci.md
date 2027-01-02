# T437 — iOS 시뮬레이터 테스트를 CI에서 빼고 로컬로 대신한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

`native.yml`은 main에 iOS가 바뀌어 머지되면 macOS 러너에서 시뮬레이터 테스트를 돈다. macOS 러너가 모자라 한 번은 20분 넘게 기다리다 취소됐다(T436).
사용자가 Xcode를 27.3으로 올려 이 Mac에서 `xcodebuild test`가 돈다(T436). 그래서 로컬이 대신한다.

## 작업 내용

- `native.yml`: `push` 트리거를 빼고 `workflow_dispatch`만 남긴다. 워크플로는 지우지 않는다. CI에서 다시 돌릴 필요가 생기면 트리거를 되살린다.
- `docs/claude-code-workflow.md` "검사와 CI": 로컬 시뮬레이터 테스트 명령을 적고, `native.yml`을 바꾼 PR도 로컬 결과로 머지한다고 적는다.
- Android(`native-android.yml`)는 그대로다. 우분투 러너라 기다림이 없다.

## 완료 기준

- [x] `bun test ./scripts/ci/check-pr-workflow-keys.test.ts ./scripts/ci/pr-check-steps.test.ts`: 166개 통과
- [x] `bun scripts/ci/check-pr-workflow-keys.ts .github/workflows`: 통과

## 대화 기록

> **사용자**(2027-01-02): ci에서 시뮬레이터 테스트하는거 필요하긴해 근데 너무 오래걸리니깐 로컬에서 대신하고 일단 원격에서는 스킵하는 형태로 작업하자 나중에 ci에서는 넣을수도 있으니깐 ci 자체를 없애지는 말고

## 작업 로그

- 2027-01-02: `native.yml`을 수동 실행만 남기고 회차 문서를 고쳤다.
