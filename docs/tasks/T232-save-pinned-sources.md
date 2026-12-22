# T232 — 고정한 원문은 sha256을 비교한 뒤에만 저장된다는 것을 받기 스크립트 넷 모두에서 CI가 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

CI의 네 검사는 밖에서 받은 원문을 읽고 판정한다. 원문은 `scripts/ci/pinned-*.ts`에 sha256으로 고정했고, `scripts/ci/fetch-*.ts` 넷이 받아서 저장한다.
main 7927718에서 스크립트마다 "받기 → 비교 결과 확인 → 저장"을 따로 이었다. 비교하는 `downloadPinned`는 테스트가 있었지만, 스크립트가 그 결과를 거쳐 저장하는지는
`fetch-argocd-release-files.ts`만 테스트로 고정돼 있었다(T231 리뷰 R1). 나머지 셋(`fetch-kubernetes-openapi.ts`, `fetch-eks-kubernetes-versions.ts`, `fetch-argocd-release-schedule.ts`)은
비교 없이 받아 저장하게 바꿔도 테스트가 모두 통과했다(76회차 아키텍처 실측). 그러면 고정한 것과 다른 원문으로 판정해도 CI가 초록이다.
77회차 아키텍처 설계가 이 태스크를 정했다. 같은 회차의 T233(로컬 클러스터 버전)과 동시에 진행한다.

## 작업 내용

목적 하나: 고정한 원문은 sha256을 비교한 뒤에만 저장된다는 것을 네 받기 스크립트 모두에서 CI가 지킨다.

1. `scripts/ci/pinned-download.ts`: `savePinned(files)`를 더했다. `{ url, sha256, output }` 목록을 모두 받아 비교하고, 하나라도 틀리면 아무 파일도 저장하지 않고 오류를 준 순서대로 모두 돌려준다.
   모두 맞으면 저장하고 파일마다 성공 문구를 돌려준다. `downloadPinned`는 이제 export하지 않는다. 이 모듈에서 원문을 얻는 길은 `savePinned` 하나다.
2. 네 스크립트는 인자 확인 → 고정 값(또는 태그) 확인 → `savePinned` 순서만 가진다. `writeFileSync`를 부르지 않는다. 출력 문구, 종료 코드, 인자는 그대로다.
3. `scripts/ci/pinned-download.test.ts`: `downloadPinned` 테스트 넷을 `savePinned` 기준으로 옮기고, 두 파일 가운데 앞만·뒤만 틀릴 때 맞는 파일도 저장되지 않는 것과 두 오류가 준 순서대로 모두 나오는 것을 더했다.
4. `scripts/ci/fetch-pinned-sources.test.ts`(새): 테스트가 없던 세 스크립트를 `bun --preload`로 `fetch`를 바꿔 실제로 실행한다. 고정 파일의 주소와 sha256이 오류에 그대로 나오고, 종료 코드가 1이고,
   저장 경로에 파일이 없어야 한다. 기대값은 고정 파일에서 읽으므로 버전을 올려도 테스트를 고치지 않는다.
5. `.github/workflows/test.yml` checks job의 "Argo CD components tests" 앞에 두 테스트를 돌리는 단계를 두고, 그 job이 원문을 처음 받는 단계보다 앞인지 테스트로 고정했다.

아키텍처 시안에서 고친 것:

- 오류 순서 테스트는 sha256이 다른 파일을 앞에, 연결할 수 없는 파일을 뒤에 둔다. 시안은 반대였다. 연결 실패가 먼저 끝나므로 오류를 끝난 순서로 모으는 구현도 통과할 수 있었다.
- "앞만·뒤만" 테스트 표는 틀린 파일만 적고 오류 문구는 테스트 본문에서 한 번만 만든다. 한 줄이 Biome 폭(130)을 넘었고 같은 문구가 두 번 나왔다.

이번 테스트가 잡지 않는 것: 스크립트에서 `commitErrors`·`tagErrors` 호출을 빼는 변경. 고정 값의 꼴 자체는 `eks-version-support.test.ts`, `argocd-support.test.ts`, `kubernetes-openapi.test.ts`가
직접 검사하므로 꼴이 틀린 값은 그 테스트에서 실패한다.

동작이 달라지는 한 경우: 파일 쓰기 자체가 실패할 때(예: 없는 디렉터리) `fetch-argocd-release-files.ts`는 첫 파일의 성공 문구를 먼저 찍지 않는다. 문구를 모두 저장한 뒤에 찍기 때문이다.
예외로 끝나는 것과 종료 코드 1은 같다.

하지 않은 것: 고정 값과 주소 만들기 함수 변경, `security.yml`(이미 `pinned-download.test.ts`를 돌린다), `fetch-argocd-release-files.test.ts` 변경(고치지 않고 통과하는 것이 네 번째 스크립트의 동작이 그대로라는 근거다),
`argocd-support.ts`와 `deployment.md`(T233 자리).

## 완료 기준

- [x] 실제 네트워크로 돌린 네 스크립트의 성공 출력과 저장한 파일이 main과 같다
- [x] 새 테스트 통과, `fetch-argocd-release-files.test.ts`는 고치지 않고 통과
- [x] 변이가 모두 테스트를 실패시킨다(작업 로그)

CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> main 7927718에서 네 스크립트를 읽고 확인했습니다. sha256 비교 뒤 저장으로 잇는 코드가 스크립트마다 따로 있고, 그 연결을 고정한 테스트는 `fetch-argocd-release-files.ts`에만 있습니다.
>
> 시안에서 한 가지를 고칩니다. 오류 순서 테스트는 늦게 끝나는 파일을 앞에 둡니다. 시안처럼 바로 실패하는 연결 오류가 앞이면, 오류를 끝난 순서대로 모으는 잘못된 구현도 통과할 수 있습니다.

## 작업 로그

- 2026-12-22: 네 스크립트를 main과 이 브랜치에서 실제 네트워크로 돌려 출력·종료 코드·저장한 다섯 파일의 sha256이 같은 것을 diff로 확인했다. 관련 테스트 34개가 통과했다.
- 2026-12-22: 별도 작업 폴더에서 변이 33개가 모두 테스트를 실패시켰다. 세 스크립트마다 다섯(비교 없는 `fetch`로 저장, 다른 sha256, 오류 무시, 다른 주소, 인자 확인 삭제), `fetch-argocd-release-files.ts` 다섯(둘째 파일 빼기, 고칠 파일 안내 빼기, 다른 sha256, 두 파일 순서 바꿈, 오류 무시),
  `pinned-download.ts` 열(비교 삭제, HTTP 상태 확인 삭제, 첫 오류만, 오류여도 맞는 파일 저장, 모두 틀려야만 오류, 첫 파일만 저장, 쓰기 삭제, 오류를 끝난 순서로 모음, 받는 대로 저장, 성공 문구 첫 파일만), 워크플로 셋(테스트 파일 하나 빼기, 단계 삭제, 단계를 원문 받기 뒤로).
- 2026-12-22: 로컬 `bun test ./scripts/ci/`는 1,150개 통과, 6개 실패. 실패 6개는 이 환경에 tflint가 없어 돌 수 없는 `helm-release-version-policy.test.ts`이고 CI terraform job이 돌린다.
