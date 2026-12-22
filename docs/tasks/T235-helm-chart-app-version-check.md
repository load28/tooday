# T235 — Argo CD·metrics-server 차트의 appVersion과 덮은 이미지 태그가 맞는지 CI가 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

Terraform은 Argo CD와 metrics-server를 차트로 깔면서 이미지 태그를 values 파일로 덮는다. 차트 템플릿은 그 차트의 `appVersion`에 맞춰져 있으므로 둘의 마이너가 갈라지거나 태그가 더 오래되면
시험되지 않은 조합이 깔린다. main 9b80d44의 `docs/operations/deployment.md` 125행과 135행은 이 관계를 "사람이 확인한다"고 적었고, 차트만 또는 태그만 바꿔도 CI가 통과했다.
78회차 아키텍처 설계가 이 태스크를 정했다. 같은 회차의 T234(scripts 타입 검사)와 동시에 진행하고 T234가 먼저 머지된다.

근거 원문(2026-12-22에 직접 받아 확인):

| 위치 | 내용 |
| --- | --- |
| `argo-cd-10.20.12.tgz` | sha256 `f97db3ac…`, `Chart.yaml` `appVersion: v3.6.6`. `templates/_common.tpl` `argo-cd.defaultTag`는 `default .Chart.AppVersion .Values.global.image.tag`. 하위 차트 `charts/redis-ha/Chart.yaml`도 들어 있다 |
| `metrics-server-3.14.0.tgz` | sha256 `c2ca1185…`, `Chart.yaml` `appVersion: 0.9.0`(`v` 없음). `templates/_helpers.tpl` `metrics-server.image`는 `default (printf "v%s" .Chart.AppVersion) .Values.image.tag` |
| 두 저장소의 gh-pages 가지 `index.yaml` | 두 버전의 `digest`가 위 sha256과 같고 `urls`가 위 묶음의 GitHub 릴리스 주소다 |
| terraform-provider-helm v3.3.0 `helm/resource_helm_release.go` 281·458·539행 | `chart`는 Required, `repository`는 Optional, `version`은 Optional+Computed라 설정에 적은 값을 plan에서 안다 |

## 작업 내용

목적 하나: Terraform이 까는 두 차트의 `appVersion`과 덮은 이미지 태그가 같은 마이너이고 태그의 패치가 더 낮지 않은 것을 CI가 지킨다.

| 값 | 원천 | 확인하는 자리 |
| --- | --- | --- |
| 까는 차트(repository·chart·version) | `addons.tf`·`variables.tf` | terraform job: plan의 두 릴리스 값 = `pinned-helm-charts.json` |
| 차트 묶음 | `pinned-helm-charts.json`의 sha256 | checks job: sha256이 같을 때만 저장(`savePinned`, T232) |
| appVersion | 묶음 안 `<차트>/Chart.yaml` | checks job: `name`·`version`이 고정 값과 같은지 먼저 본다 |
| 이미지 태그 | `argocd-values.yaml`, `metrics-server-values.yaml` | 기존 읽기 규칙 그대로 |

1. `scripts/ci/pinned-helm-charts.json`(새): 릴리스마다 repository·chart·version·sha256. 버전을 한 번 더 적지만 sha256이 버전마다 달라 차트를 바꾸면 어차피 고치는 파일이고, 어긋나면 terraform test가 실패한다.
   terraform test가 `jsondecode(file(...))`로 읽도록 JSON으로 둔다.
2. `scripts/ci/helm-charts.ts`(새): 두 차트의 표, 묶음에서 `Chart.yaml` 읽기(`Bun.Archive`, 새 의존성 없음), 판정 함수. `v`는 있어도 없어도 되고, 정확한 `<주>.<부>.<패치>`가 아니면 판정하지 않고 실패한다.
3. `scripts/ci/fetch-helm-charts.ts`, `scripts/ci/check-helm-charts.ts`(새): 받기와 검사. 두 차트의 오류를 모두 보인다.
4. `scripts/ci/metrics-server-image-tag.ts`(새): `scripts/local-cluster-version.ts`에 있던 태그 규칙을 옮겨 둘이 함께 쓴다. 문구는 그대로이고 `local-cluster.test.ts`는 고치지 않았다.
5. `deploy/terraform/tests/chart_versions.tftest.hcl`: run `helm_releases_match_pinned_charts`.
6. `.github/workflows/test.yml` checks job: 테스트 → 받기 → 검사 세 단계.
7. `deploy/terraform/variables.tf`의 `argocd_chart_version` 설명과 `docs/operations/deployment.md`.

아키텍처 시안에서 고친 것:

- 묶음에서 `Chart.yaml`을 읽지 못했을 때 검사 스크립트가 통과하게 바꿔도 시안의 테스트가 모두 통과했다. 두 차트 가운데 하나만 읽지 못하는 테스트를 각각 더했다.
- 이미지 태그의 꼴이 틀린데 통과하게 바꾸는 것과, 두 릴리스의 고정 값을 서로 바꾸는 것도 시안의 테스트를 통과했다. 테스트를 더했다.
- 시안은 `helm-charts.ts`에서 `Bun.YAML.parse`를 불러, YAML 읽기를 `rendered-manifest.ts` 한 곳에만 두는 기존 테스트(T211)를 깨뜨렸다. `readResources`에서 글자를 읽는 부분을 `parseResources`로 나누고 묶음 안의 `Chart.yaml`도 이 함수로 읽는다. `readResources`의 동작은 그대로다.
- 오류 문구의 조사(`Chart.yaml가` → `Chart.yaml이`)를 고쳤다.

고르지 않은 대안: git 태그의 `Chart.yaml`(까는 것은 묶음이고 둘이 같다는 보장이 없다), `index.yaml` 고정(새 차트마다 바뀐다), `addons.tf`를 글자로 읽기(HCL을 정규식으로 읽게 된다).

확인하지 않는 것은 `deployment.md` "차트 appVersion과 이미지 태그 맞춤" 절 끝에 적었다.

## 완료 기준

- [x] 실제 두 묶음으로 통과하고, 태그를 바꾸면 실패한다
- [x] 새 테스트 통과, `local-cluster.test.ts`는 고치지 않고 통과
- [x] 변이가 모두 테스트를 실패시킨다(작업 로그)
- [x] CI 실측: terraform 값 변이 여섯이 새 run에서 실패

T234가 머지된 main을 받은 뒤 `bun run typecheck`가 이 태스크의 파일까지 통과하는지와 CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

### 리뷰 반영

- R1(리뷰 필수, 아키텍처 대조 S1과 같은 지적): terraform job의 `terraform test` 단계를 지우거나, 다른 폴더에서 돌리거나, `-filter`로 좁혀도 테스트가 모두 통과했다. 고정한 차트가 실제로 까는 차트와 같은지는 이 단계만 본다.
  이 PR 전부터 있던 빈칸이지만 이번 검사의 전제라 `check-helm-charts.test.ts`의 CI 연결 테스트에서 그 단계 전체를 비교한다.
- S1(리뷰 권장): 묶음 주소는 고정 파일의 `repository`와 이어져 있지 않아, `addons.tf`와 고정 파일의 `repository`를 똑같이 바꾸면 검사는 여전히 전 저장소의 묶음을 본다. `deployment.md`의 확인하지 않는 것에 적었다.
  고정 값만으로 막는 규칙은 세울 근거가 없다. Helm은 `repository`의 `index.yaml`에서 그 버전의 `urls` 첫 주소를 쓰고(helm v3.20.2 `pkg/repo/chartrepo.go` 271~282행), 그 주소는 다른 호스트일 수 있다.
  지금 두 저장소도 `repository`는 github.io, 묶음은 github.com이다. CI가 `index.yaml`을 받아 비교하면 알 수 있지만, 내용이 계속 바뀌어 sha256으로 고정할 수 없는 입력을 CI에 들이는 일이라 이 태스크에서는 하지 않는다.
- S2(리뷰 권장): 고정 파일에만 차트를 더하고 검사 표에서 빠뜨려도 로컬 테스트가 통과했다. 표의 릴리스가 고정 파일의 키와 같은 것을 테스트로 고정했다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계 동의합니다. 바로 구현합니다.
>
> 두 차트 묶음을 받아 확인했습니다. sha256은 저장소 `index.yaml`의 digest와 같고, 주소·버전·appVersion(v3.6.6, 0.9.0)도 노트와 같습니다. 태그가 비면 appVersion을 쓰는 템플릿 규칙도 원문에서 확인했습니다.
>
> 시안에서 `Chart.yaml가`로 적힌 오류 문구의 조사만 고칩니다. terraform test와 Biome은 이 환경에 없어 CI에서 확인합니다.

## 작업 로그

- 2026-12-22: 실제 두 묶음을 받아 통과를 확인했다. 같은 묶음으로 Argo CD 태그를 `v3.6.5`·`v3.7.0`으로, metrics-server 태그를 `v0.8.1`로 바꾸면 각각 실패했다.
- 2026-12-22: 첫 구현에서 로컬 변이 57개(아키텍처 30개, 개발 27개)가 모두 테스트를 실패시켰다. 개발 쪽은 한쪽 차트만 검사, `Chart.yaml`·`appVersion`·태그를 읽지 못했는데 통과, 다른 차트인데 통과, 종료 코드 0,
  고정 값 바뀜, CI 단계 삭제·순서 바꿈·실패 무시를 포함한다.
- 2026-12-22: 로컬 `bun test ./scripts/`는 1,235개 통과, 6개 실패. 실패 6개는 이 환경에 tflint가 없어 돌 수 없는 `helm-release-version-policy.test.ts`이고 CI terraform job이 돌린다.
- 2026-12-22: CI 임시 커밋으로 terraform 값 변이 여섯을 쟀다. `addons.tf` metrics-server 차트 `3.13.1`, `variables.tf` Argo CD 기본값 `10.20.11`, 고정 파일의 Argo CD 버전만, 고정 파일의 metrics-server 버전만,
  Argo CD `repository`, metrics-server `chart`. 여섯 모두 `helm_releases_match_pinned_charts`만 실패했고 바꾸지 않은 상태는 통과했다. 첫 측정에서는 앞 변이가 고정 파일에 남아 뒤 셋의 결과가 섞여,
  변이마다 모든 파일을 되돌리게 고쳐 그 셋을 다시 쟀다. 임시 단계는 지웠다.
- 2026-12-22: 같은 CI에서 진짜 `@types/bun`으로 scripts를 타입 검사했다. 이 태스크의 파일에는 오류가 없었고, 나온 오류 7개는 T234가 고치는 세 파일에 있었다. Biome이 두 테스트 파일의 줄바꿈을 지적해 고쳤다.
- 2026-12-22: T234가 머지된 main을 머지 커밋으로 받았다. 충돌은 `index.md` 행뿐이었다.
- 2026-12-22: 리뷰 R1·S1·S2 반영. 변이 여섯(`terraform test` 단계 삭제, 저장소 루트에서 실행, `apps/bff`에서 실행, `-filter`로 좁힘, `|| true`, 고정 파일에만 차트 추가)을 더해 로컬 변이 63개를 합친 상태에서 모두 다시 돌렸고, 모두 테스트를 실패시켰다.
