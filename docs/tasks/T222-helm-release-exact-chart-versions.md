# T222 — 모든 Helm 릴리스가 정확한 차트 버전으로 설치되게 하고 CI에서 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-20
- 완료: 2026-12-20

## 배경

`deploy/terraform/addons.tf`의 `helm_release` 넷 중 `aws_load_balancer_controller`·`external_secrets`·`metrics_server`에는 `version`이 없었다.
`argocd`만 `var.argocd_chart_version`(기본 `9.1.5`)을 썼고, 이 변수는 tfvars로 아무 문자열이나 넣을 수 있었다. 72회차 아키텍처 설계(71회차 다음
후보 1)가 이 태스크로 정했다.

근거 원문(아키텍처가 설계 단계에서 열어 확인, 개발이 같은 행을 다시 봄):

| 위치 | 원문·내용 |
| --- | --- |
| hashicorp/terraform-provider-helm v3.3.0(lock) `docs/resources/release.md` 63행 | "`version` … Specify the exact chart version to install. If this is not specified, the latest version is installed." |
| 같은 버전 `helm/resource_helm_release.go` 1374~1380행 `getVersion` | 값이 없고 `devel`이면 `>0.0.0-0`, 아니면 앞뒤 공백만 지운 값을 Helm에 넘긴다 |
| helm v3.20.2 `pkg/repo/index.go` 183~223행 `Get` | 빈 값이면 제약 `*`(최신). 아니면 `semver.NewConstraint(version)`으로 풀어 제약을 만족하는 첫 버전을 고른다 |
| metrics-server master `README.md` 호환표 | 0.9.x는 쿠버네티스 1.34+, 0.8.x는 1.31+. "The kube-apiserver version must be within the supported Kubernetes version range" |

그래서 `version`이 없으면 apply마다 최신 차트가, `1.2`·`~1.2.3`·`>=1` 같은 값이면 범위 안의 첫 버전이 설치된다. 클러스터 `kubernetes_version` 기본은
1.33(`variables.tf`)인데 metrics-server 최신 차트 3.14.0은 appVersion 0.9.0(1.34+)이라, 지금 미고정 상태로 apply하면 지원 밖 버전이 깔린다.

## 작업 내용

목적 하나: 모든 Helm 릴리스가 정확한 차트 버전으로 설치되고, 그렇지 않은 설정은 CI가 막는다.

1. `addons.tf` 차트 3개에 `version` 리터럴을 둔다. 고르는 규칙: 프리릴리스가 아닌 최신 차트 중 그 프로젝트 문서와 차트 `kubeVersion`이 1.33을 허용하는 것.
   아래는 CI가 각 저장소 `index.yaml`을 직접 받아 읽은 값이다(run 50625622809, job 156212790479).

   | 차트 | 버전 | appVersion | kubeVersion | created | digest |
   | --- | --- | --- | --- | --- | --- |
   | aws-load-balancer-controller | 3.8.0 | v3.8.0 | 없음 | 2026-12-15T01:31:50Z | `a221ea52eecf64f9a9006b608c029fc8c263c2a289af035d267a9c57a116aa79` |
   | external-secrets | 3.0.0 | v3.0.0 | `>= 1.30.0-0` | 2026-12-18T15:33:27Z | `94fd12937d82a2c26b809b1bf4b1d1425f89ee10d9e9ff420d45891f3cbed56a` |
   | metrics-server | 3.13.1 | 0.8.1 | 없음 | 2026-06-11T10:23:35Z | `084e6edb680cf4e2acc30bd496568c53fdf663cbacf6e17876b25785c35b7a13` |
   | argo-cd(변수 기본, 그대로) | 9.1.5 | v3.2.1 | `>=1.25.0-0` | 2025-11-30T19:00:18Z | `0722459b3afd6c2d3d8be7954805e00bdfae2c48f4c33255752711565408935e` |

   - LBC: 3.8.0이 최신이다. kubernetes-sigs/aws-load-balancer-controller v3.8.0(970f67c) `docs/deploy/installation.md` 22행 "v2.5.0+ requires
     Kubernetes 1.22+" 뒤로 v3에 대한 별도 요구는 없다. 같은 태그 `docs/install/iam_policy.json`과 eks-pod-identity v2.12.0(5d978fa)
     `aws_lb_controller.tf`의 정책 액션을 비교했다. 모듈에 없는 것은 `secretsmanager:CreateSecret`(`elasticloadbalancing-nlb*` 한정) 하나다.
     이 액션은 NLB QUIC CID 암호화용이라(`docs/guide/use_cases/quic_cid_encryption/index.md` 62행) ALB만 쓰는 이 저장소와는 관계없다.
   - ESO: 3.0.0이 지원되는 유일한 minor다(`docs/introduction/stability-support.md` "only supports the most-up-to date, current minor version",
     표 3.0 행 2026-12-18). 차트 `kubeVersion` `>= 1.30.0-0`이 1.33을 허용한다. 같은 저장소 helm-chart-3.0.0 태그(3384e87)
     `docs/guides/migration-3.0.md`의 깨지는 변경은 v1beta1 제거·네임스페이스 finalizer·TLS 최소 버전·RBAC다. 이 저장소 매니페스트는 모두
     `external-secrets.io/v1`이고(`deploy/k8s/cluster/cluster-secret-store.yaml`, production `external-secret.yaml`) 차트 값은
     `serviceAccount.create`·`name`뿐이라 해당이 없다. 3.0의 시험 쿠버네티스 버전은 1.37이라고 표가 적는다.
   - metrics-server: 최신 3.14.0(appVersion 0.9.0)은 1.34+라 고르지 않는다. 0.8.x(1.31+) 중 최신 차트 3.13.1을 고른다.
2. `addons.tf` locals에 `chart_version_pattern`을 한 번만 둔다. 값은 semver/semver master `semver.md`의 "numbered capture groups"
   정규식 그대로다(HCL 이스케이프를 푼 값이 원문과 같음을 확인). Terraform `regex`와 OPA `regex.match` 모두 Go RE2이고, `$`는 `(?m)` 없이
   텍스트 끝에만 맞아 끝 개행도 거부한다.
3. `variables.tf` `argocd_chart_version`에 `can(regex(local.chart_version_pattern, var.argocd_chart_version))` validation을 둔다.
   Terraform 1.9부터 validation이 다른 객체를 참조할 수 있다(하한 1.14).
4. `.tflint.hcl`에 `plugin "opa"`(tflint-ruleset-opa 0.12.0, 최신 태그 cc6e5b7, `signature = "attestation"`)를 둔다.
   tflint v0.66.0 `docs/user-guide/plugins.md`: `version`은 필수이고 범위를 받지 않는다. `attestation`은 artifact attestation만 받는다.
5. `.tflint.d/policies/helm_release_version.rego`(규칙 `opa_deny_helm_release_chart_version`):
   - `terraform.resources("helm_release", {"version": "string"}, {"expand_mode": "none"})` — `count`·`for_each`가 0이거나 정적으로 알 수
     없어도 릴리스를 돌려준다(`docs/handling_special_values.md` "Unknown values in meta-arguments").
   - 이슈: `version` 없음(블록 위치), null, 정적으로 알 수 없음(변수 기본값 없음·모듈 출력·`each.value`), 문자열인데 패턴 불일치.
     숫자 `1.2`는 문자열 `"1.2"`로 바뀌어 불일치다.
   - 패턴은 `terraform.locals`로 실제 local을 읽는다. local이 없으면 이슈 하나, 정적으로 알 수 있는 올바른 정규식 문자열이 아니면(알 수 없음·null·
     숫자·잘못된 정규식) 이슈 하나를 내고, 이때 불일치 이슈는 내지 않는다(조용한 통과 없음).
6. 테스트 세 겹:
   - Rego `_test.rego` 15개(`TFLINT_OPA_TEST` 단계): `terraform.resources`만 `mock_resources`로 바꾸고 `terraform.locals`는 실제 설정을 읽어
     정확 7행·부정확 24행 표를 한 줄에 릴리스 하나씩 만들어 줄 번호까지 맞춘다. `mock_locals`는 local 없음·알 수 없음·null·숫자·잘못된
     정규식 행에만 쓴다.
   - `scripts/ci/helm-release-version-policy.test.ts` 6개: 실제 TFLint 러너. tflint-ruleset-opa v0.12.0 `opa/tester/runner.go`의 테스트 러너는
     `var`만 평가하고 meta-argument를 보지 않는다("dynamic blocks, meta-arguments and overrides are not considered", "It is an error to evaluate
     anything other than a variable"). 그래서 `count = 0`·알 수 없는 `count`·`each.value`·모듈 출력 행은 `deploy/terraform`을 임시 폴더에 복사하고
     행 파일을 더해 `tflint --format=json --only=opa_deny_helm_release_chart_version`로 확인한다.
   - `tests/chart_versions.tftest.hcl` 7개(`terraform test` 단계): `mock_provider` aws·helm·random과 중첩 모듈 4개 `override_module`로
     전체 plan을 돈다. 통과 2행(`9.1.5`, `9.2.0-rc.1+build.5`)과 오류 5행(`9.1`, `v9.1.5`, `~9.1.5`, ` 9.1.5`, `9.1.5\n`). 전체 표는 Rego가
     실제 local로 맡고, 여기 행은 validation이 그 local을 그대로 쓰는지 확인하도록 골랐다.
7. `test.yml` terraform job: "Install TFLint plugins (tflint --init)"(`GITHUB_TOKEN`), "Chart version policy tests (TFLINT_OPA_TEST)"(Lint 앞),
   "Chart version policy runner tests"(setup-bun 뒤). 단계 키는 name·run·env·working-directory만 쓴다(T219 허용 목록 안).
8. `docs/operations/deployment.md`에 "클러스터 애드온 차트 버전 (T222)" 절을 둔다.

### 한계

- 루트 모듈만 본다. 중첩 모듈 넷은 레지스트리 모듈이고(`call_module_type` 기본 local이라 TFLint가 들어가지 않는다), 그 안에 `helm_release`가
  없다(CI `.terraform/modules` 검색에서 쓰이지 않는 `examples/` 밖에는 없음).
- 정책은 변수의 기본값만 평가한다. tfvars·`-var`·`TF_VAR_` 값은 보지 못하므로, 버전을 변수로 받으면 그 변수에도 같은 local로
  validation을 둔다(지금 `argocd_chart_version`).
- terraform-provider-helm v3.3.0 `helm/resource_helm_release.go` 1343~1359행 `useChartVersion`이 참이면 `version`을 Helm에 넘기지 않는다
  (1333~1335행). 참인 경우는 `chart`가 URL(OCI 제외), 작업 폴더에 `chart` 값과 같은 경로가 있음, `repository`가 로컬 경로다.
- 차트 서명·digest 검증(`verify`), 클러스터 쿠버네티스 버전과 맞는지, 그 버전이 저장소 index에 실제로 있는지는 보지 않는다. index에 같은
  문자열이 없으면 helm v3.20.2 `pkg/repo/index.go` 183~223행 `Get`이 그 값을 `=` 제약으로 풀고, SemVer 우선순위는 빌드 메타데이터를 무시해
  (semver.org 10항) 다른 빌드가 깔릴 수 있다. 지금 네 값은 index에 정확히 있다.

## 완료 기준

- [x] CI: tflint `--init`이 attestation으로 플러그인을 검증하고 설치한다
- [x] CI: Lint·`TFLINT_OPA_TEST`·러너 테스트·`terraform test`가 모두 통과한다
- [x] CI 임시 커밋 변이가 모두 한 겹 이상의 테스트를 실패시킨다(작업 로그)
- [x] CI: 임시 커밋을 되돌린 뒤 모든 job 초록

## 대화 기록

> **사용자**: 한회차 더해봐

## 작업 로그

- 2026-12-20: 설계에 동의하고 보완 하나를 냈다(값 표는 Rego와 tftest가 파일로 함께 쓸 수 없어, 전체 표는 실제 local을 읽는 Rego가, tftest는
  배선 확인 행을 맡는다). 아키텍처가 받아들이며 조건 둘을 더했다: Rego는 `terraform.locals`를 실제 설정에서 읽고 `mock_locals`는 local 없음·
  알 수 없음 행에만, tftest에는 plan이 성공하는 통과 행을 둔다. 모두 반영했다.
- 2026-12-20: CI 임시 커밋으로 실측했다(초안 PR #235, 임시 스크립트는 프로젝트 공유 폴더의 T222 작업 노트).
  - (a) `tflint --init`(run 50626138298, job 156214390513): GitHub API로 attestation을 받아 "Verifying using artifact attestations" →
    "Verified signature successfully". 서명 신원은 terraform-linters/tflint-ruleset-opa `release.yml@refs/tags/v0.12.0`(cc6e5b7).
  - (b) `argocd_chart_version` 기본을 `9.1`로 바꾸면 Lint가 `addons.tf:62:22` 불일치 이슈로 실패(job 156212790479).
  - (c) `count = 0`이고 `version` 없는 릴리스를 더하면 Lint가 그 블록에서 실패. 바꾸지 않은 Lint는 0으로 통과.
  - (d) index.yaml 4개를 실제 저장소 주소에서 받아 위 표 값을 확인했다.
  - (e) `.terraform/modules` 안에서 helm을 쓰는 파일은 eks 모듈 `examples/karpenter`·`examples/eks-hybrid-nodes`뿐이다(호출하지 않는 예제).
  - (f)(g) 변이(run 50626530752, job 156215595826). 숫자는 `TFLINT_OPA_TEST`/러너 테스트/tftest 종료 코드:
    | 변이 | 결과 |
    | --- | --- |
    | 바꾸지 않음 | 0/0/0 |
    | `expand_mode` none → expand | 0/1/0 (러너 테스트 3개 실패: count 0·알 수 없는 count·each.value) |
    | 알 수 없음 규칙 빼기 | 2/1/0 |
    | 실제 local에서 `^` 지우기 | 2/0/1 (` 9.1.5` 행) |
    | 실제 local에서 `$` 지우기 | 2/0/1 (`9.1.5\n` 행) |
    | local 없으면 통과 | 2/0/0 |
    | null 규칙 빼기 | 2/0/0 |
    | 없음 규칙 빼기 | 2/1/0 |
    | `regex.is_valid` 빼기 | 2/0/0 |
    | validation을 `true`로 | 2/0/1 |
    | validation을 앵커 없는 정규식으로 | 2/0/1 |
    | validation을 `^v?…$`로 | 2/0/1 |
  - 과정에서 고친 것: Rego 집합 내포 `{i + 1 | …}`는 `|`가 합집합 연산자로 읽혀 파싱 오류 → 본문에서 변수에 담는다. 테스트 러너가 모듈 출력·
    `each.value`·meta-argument를 다루지 못해 그 행을 실제 러너 테스트로 옮겼다. tftest는 목 공급자만으로는 중첩 모듈 안 IAM 정책 JSON·ARN
    검증에서 막혀 `mock_data "aws_iam_policy_document"` 기본 JSON과 중첩 모듈 `override_module`을 두었다(통과 7개, 약 6초).
    불일치 규칙 안에서 패턴을 따로 변수에 담던 줄은, 패턴이 정의되지 않으면 `regex.match`가 정의되지 않아 결과가 같음을 변이로 확인하고 뺐다.
  - 작업 환경에는 도구를 설치하지 않았고, tflint·terraform·biome 확인은 모두 CI에서 했다.
- 2026-12-20: 리뷰 R1(#235 코멘트) 반영. 필수: deployment.md·이 문서 한계에 "정책은 변수 기본값만 본다 → 버전 변수에도 같은 validation",
  `useChartVersion`의 세 경우(공급자 v3.3.0 1343~1359행을 직접 열어 확인)를 적었다. 권장: S1 null 규칙의 unknown 가드를 뺐다(알 수 없는 값에는
  `value` 키가 없어 `is_null`이 정의되지 않으므로 결과가 같다). S2 기본값 `~1.2.3`·`1.2.3`인 `sensitive` 변수 두 릴리스가 알 수 없음 이슈 둘인지
  Rego 테스트로 고정했다(플러그인 v0.12.0 `opa/funcs/conversion.go` 316~333행이 민감 값을 unknown으로 바꾼다). S3 index에 없는 버전의 결과를
  문서에 적었다. S4는 앞 커밋에서 반영.
