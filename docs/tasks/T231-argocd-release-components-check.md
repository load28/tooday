# T231 — 설치하는 Argo CD 태그의 원문이 적은 kustomize·쿠버네티스 버전과 저장소 값이 맞는지 CI가 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

`docs/operations/deployment.md` "Argo CD 버전" 규칙은 이미지 태그를 정하면 그 태그의 원문에 맞춰 두 값을 함께 고르게 한다.
`kubernetes_version`은 Tested versions 표에 있어야 하고(규칙 1), CI가 렌더에 쓰는 kustomize는 `hack/tool-versions.sh`의 버전이어야 한다(규칙 5).
둘 다 사람이 확인했다. 태그만 올리거나 쿠버네티스만 올리면 시험되지 않은 조합이나 Argo CD와 다른 렌더 도구로도 CI가 통과했다.
76회차 아키텍처 설계가 이 태스크를 정했다. 같은 회차의 T230(쿠버네티스 1.37)과 동시에 진행한다.

근거 원문(2026-12-22에 직접 받아 확인):

| 위치 | 내용 |
| --- | --- |
| argoproj/argo-cd `v3.6.7` `hack/tool-versions.sh` | 1,531바이트, sha256 `15cbdf347000bec0cd5f583c62b32b6750c3470050a40393b2c1adf322db6ffd`. `KUSTOMIZE_VERSION=5.8.3` 한 줄. `v3.6.6`과 같다 |
| 같은 태그 `docs/operator-manual/tested-kubernetes-versions.md` | 195바이트, sha256 `abe144e381377f14bef614743d76de69a60a0ec49cd5904304160ec5ea337395`. 표 하나뿐이고 3.6 행은 `v1.37, v1.36, v1.35, v1.34`. `v3.6.6`과 같다 |
| `v3.5.13`의 두 파일 | sha256이 `aa737781…`, `5f32e190…`으로 둘 다 다르다. 태그만 바꾸면 받기 단계에서 실패한다 |
| kustomize 릴리스 `checksums.txt` | `linux_amd64` v5.8.3 `cb9e3119…`(지금 값), v5.7.0 `0d98f06d…`(CI 변이에 쓴 값) |
| GFM 명세 0.29 "Tables (extension)" | T227 문서의 같은 행. 칸 나누기·구분 행·표의 끝 규칙을 두 검사가 함께 쓴다 |

## 작업 내용

목적 하나: 설치하는 Argo CD 태그의 원문이 적은 kustomize 버전과 시험한 쿠버네티스 버전이 저장소 값과 맞는지 CI가 지킨다.

1. 태그의 원천은 `deploy/terraform/argocd-values.yaml`의 `global.image.tag` 하나다. 새 `scripts/ci/pinned-argocd-release-files.ts`는 두 원문의 경로와 sha256만 가지고 태그를 다시 적지 않는다.
   `fetch-argocd-release-files.ts`(새)가 태그로 주소를 만들어 `downloadPinned`로 받는다. 원문이 그대로인 패치 릴리스는 고정 값을 고칠 것이 없고, 달라진 원문은 sha256에서 실패한다.
   그래서 태그와 고정 값이 어긋난 채 통과하는 경우가 없다. 이 검사는 태그와 sha256이 서로 다른 파일에 있어, 받기 오류에 고칠 파일 이름을 붙였다.
2. `scripts/ci/argocd-components.ts`(새, 판정은 순수 함수):
   - kustomize: `KUSTOMIZE_VERSION=`으로 시작하는 줄이 정확히 하나이고 전체가 `KUSTOMIZE_VERSION=<주>.<부>.<패치>`여야 한다. `v`를 붙인 값이 `kustomize version` 출력과 정확히 같아야 한다.
     환경 변수나 `test.yml`이 아니라 렌더에 쓰는 바이너리의 출력을 본다.
   - 쿠버네티스: 머리 칸이 `Argo CD version` / `Kubernetes versions`인 표 하나에서 설치한 마이너와 정확히 같은 행 하나를 고르고, 그 목록에 `v` + `kubernetesOpenApi.kubernetesVersion`이 정확히 있어야 한다.
     이 상수는 terraform job이 `kubernetes_version` 기본값과 묶는다(T223).
   - 원문을 읽지 못하면 판정하지 않고 실패한다. 오류는 지금 값, 원문 출처, 고칠 파일을 적는다.
3. `check-argocd-components.ts <values> <tool-versions> <tested> <kustomize version 출력>`(새)는 두 판정의 오류를 모두 보인다.
4. `scripts/ci/markdown-table.ts`(새): `argocd-support.ts`의 GFM 표 읽기를 옮겨 두 검사가 함께 쓴다. `argocd-support.ts`의 태그 읽기는 `readImageTag`(정확한 태그와 그 마이너)로 나누고
   `readInstalledMinor`는 그중 마이너만 쓴다. 기존 `argocd-support.test.ts`·`check-argocd-support.test.ts`는 고치지 않았다.
5. `.github/workflows/test.yml` checks job의 "Install kustomize" 뒤, 렌더 앞에 테스트 → 원문 받기 → 검사 단계. 인자 안의 명령 치환 `"$(kustomize version)"`이 실패해도 bash `-e`는 멈추지 않으므로,
   빈 문자열이 실패하는 것을 테스트로 고정했다.
6. `docs/operations/deployment.md`: 새 절 "Argo CD 릴리스 원문과 버전 맞춤 (T231)"과 CI 범위를 적은 문장들(규칙 앞 문단, 규칙 5, 지원 기간 절, 클러스터 버전 올리기 절, BFF Pod 종료 시간 절, 렌더 전제 문단).

하지 않은 것: 버전 값 변경, `variables.tf`·`pinned-kubernetes-openapi.ts`(T230), `KUSTOMIZE_SHA256` 확인 방식(설치 단계의 `sha256sum -c`가 지킨다), 차트 `appVersion`과 이미지 태그의 관계(다음 회차 후보).

## 완료 기준

- [x] 새 테스트 통과, 기존 argocd-support 테스트는 고치지 않고 통과
- [x] 로컬 코드 변이가 모두 테스트를 실패시킨다(작업 로그)
- [x] CI 실측: 실제 원문과 실제 kustomize로 통과, 저장소 값 변이 둘이 실패
- [x] CI: 임시 커밋을 되돌린 뒤 모든 job 초록

### 리뷰 반영

- R1: 받기 스크립트가 sha256을 비교하지 않게 바꿔도 테스트가 모두 통과했다. 주소에 태그가 들어가서 태그와 고정 값을 묶는 것은 이 비교뿐이다.
  내용이 다른 응답을 줄 때 두 파일의 sha256 오류, 종료 코드 1, 저장된 파일 없음을 테스트로 고정했다. `bun --preload`로 `fetch`를 바꿔 스크립트는 고치지 않았다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> - **Argo CD 원문:** v3.6.7의 두 파일은 바이트 수와 sha256이 노트와 같고, v3.6.6과도 같습니다. `KUSTOMIZE_VERSION=5.8.3`은 한 줄이고, 3.6 행에는 v1.37과 v1.36이 모두 있습니다.
> - **태그 변이:** v3.5.13은 두 파일의 sha256이 모두 달라서, 태그만 바꾸면 받기 단계에서 실패합니다.
>
> 구현에서 두 가지를 구체화합니다.
>
> 1. **태그 읽기:** `readImageTag`는 태그 문자열과 마이너를 함께 돌려주고, `readInstalledMinor`는 그중 마이너만 씁니다. 같은 문자열을 두 번 해석하면 절대 실행되지 않는 오류 분기가 생기기 때문입니다.
> 2. **받기 오류 문구:** 고칠 파일 이름인 `pinned-argocd-release-files.ts`를 붙입니다. 이 검사는 태그와 sha256이 서로 다른 파일에 있습니다.
>
> 기존 argocd-support 테스트는 고치지 않습니다.

> **Claude(코디네이터, 리뷰 전달)**: #245 리뷰 결과입니다(근거는 PR 리뷰 코멘트). 필수 1건이고 권장은 없습니다. 판정 코드에서 틀린 동작은 나오지 않았습니다.
> - R1(필수): fetch-argocd-release-files.ts 23행에서 받은 원문의 sha256을 비교하지 않도록 바꿔도 새 테스트가 모두 통과합니다. 태그와 고정 값을 묶는 것은 이 비교뿐이라 테스트로 고정해야 한다는 지적입니다.
> - 제안: 내용이 다른 응답을 줄 때 오류 두 개, 종료 코드 1, 저장된 파일 없음을 테스트로 고정합니다. bun --preload로 fetch를 바꾸면 스크립트를 고치지 않아도 되고, 지금 코드와 변이를 구분하는 것까지 확인했다고 합니다.
> 동의나 이견을 보고해 주세요. 동의하면 반영하고, 그 변이에서 새 테스트가 실패하는지 확인한 뒤 PR 코멘트를 남기고 head 커밋과 CI 상태를 보고하면 됩니다. [중략]

## 작업 로그

- 2026-12-22: 구현하고 받은 실제 원문으로 두 CLI를 돌려 통과를 확인했다. `scripts/ci` 테스트는 tflint가 없어 돌 수 없는 `helm-release-version-policy.test.ts` 6개를 빼고 모두 통과했다.
- 2026-12-22: 로컬 코드 변이 36개(판정 비교 삭제 둘, 첫 행 사용, 마이너·버전의 부분 일치 여섯, 줄·행·표가 둘일 때 허용, 칸 수·목록 꼴·머리 칸 검사 약화, 구분 행·빈 줄·이스케이프 규칙 약화,
  첫 오류만 출력, 한 판정 빼기, 오류 무시, 버전·태그 고정, 워크플로 명령과 테스트 목록 변경 등)가 모두 테스트를 실패시켰다.
- 2026-12-22: CI에서 실제 원문과 실제 바이너리로 통과를 확인했다(kustomize v5.8.3, 3.6 행의 v1.36). 저장소 값 변이는 임시 커밋으로 쟀고 되돌렸다.
  태그를 `v3.5.13`으로 바꾸면 원문 받기 단계가 두 파일의 sha256 오류로, `KUSTOMIZE_VERSION`·`KUSTOMIZE_SHA256`을 5.7.0의 값으로 바꾸면 검사 단계가 kustomize 버전 오류(지금: `v5.7.0`)로 실패했다.
- 2026-12-22: 리뷰 R1 반영. 변이 3개(두 파일 모두, `tool-versions.sh`만, Tested versions 문서만 sha256을 비교하지 않음)가 새 테스트를 실패시켰다.
- 2026-12-22: T230이 머지된 main을 머지 커밋으로 받았다. 충돌은 `index.md` 행뿐이었다. 합친 `deployment.md`를 읽어 두 태스크의 문장이 어긋나지 않는 것을 확인하고,
  CI가 확인하지 않는 것에 새 조건 4(helm 공급자가 담은 Helm의 지원 범위)를 더했다. 같은 원문으로 쿠버네티스 1.37도 통과한다.
