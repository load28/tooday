# T431 — 버전 지원 검사 시험이 PR 트리거가 없는 보안 워크플로를 따라간다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

T427이 `.github/workflows/security.yml`에서 `pull_request` 트리거를 뺐다. 그런데 두 시험이 트리거 목록에 `pull_request`가 있기를 기대한다.
그래서 T427 머지(82c6ce05)부터 main의 Security가 "EKS version support"와 "Argo CD version support" 잡에서 실패한다.

- `scripts/ci/check-eks-version-support.test.ts:128`
- `scripts/ci/check-argocd-support.test.ts:175`
- 같은 워크플로의 주석 두 줄(43·90행)도 "PR·main 푸시"라고 적혀 있다.

## 작업 내용

- 두 시험이 기대하는 트리거를 `push`, `schedule`, `workflow_dispatch`로 바꾸고 시험 이름의 "PR·main 푸시"를 "main 푸시"로 고친다.
- 워크플로 주석 두 줄을 같게 고친다. 단계와 명령은 바꾸지 않는다.

## 완료 기준

- [x] 두 시험 파일이 로컬에서 통과한다(39개)
- [x] 머지 전에 Security 워크플로를 이 브랜치로 수동 실행해 두 잡이 초록이다

## 대화 기록

> **사용자**(2027-01-02): 응 그렇게 진행해

(main CI가 빨갛면 먼저 고친다는 T427의 머지 조건에 따른 태스크다.)

## 작업 로그

- 2027-01-02: 두 시험의 트리거 기대와 워크플로 주석을 고쳤다. `bun test` 두 파일 39개 통과.
