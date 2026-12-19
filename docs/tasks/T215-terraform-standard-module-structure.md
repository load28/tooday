# T215 — Terraform 루트 모듈을 표준 모듈 구조에 맞추고 tflint 번들 규칙 전체로 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-19
- 완료: 2026-12-19

## 배경

T204는 `deploy/terraform/.tflint.hcl`에 `disabled_by_default = true`를 두고 `terraform_module_version`(exact)만 켰다. 그 PR의 목적이
모듈 버전 고정 하나였기 때문이다. 그때 참고 실행 R1(T204 작업 로그)이 번들 규칙 전체를 켜면 13건이 나온다고 기록했다.
`terraform_standard_module_structure` 1건(main.tf 없음), `terraform_documented_outputs` 6건, `terraform_documented_variables` 6건이다.

이 13건은 HashiCorp가 권하는 모듈 구조와 다르다는 뜻이다. "Standard Module Structure"
(https://developer.hashicorp.com/terraform/language/modules/develop/structure)는 이렇게 적는다.

- "`main.tf` should be the primary entrypoint."
- "`variables.tf` and `outputs.tf` should contain the declarations for variables and outputs, respectively."
- "resource creation may be split into multiple files but any nested module calls should be in the main file."
- "All variables and outputs should have one or two sentence descriptions that explain their purpose."

지금 모듈 호출 4개는 `eks.tf`(3개)·`network.tf`(1개)에 있고 `main.tf`가 없다. 변수 6개·출력 6개에는 설명이 없다.

67회차 아키텍처 노트가 "tflint 번들 규칙 전체"를 다음 후보로 남겼고, 68회차 설계가 이 태스크로 정했다.

## 작업 내용

목적 하나: tflint 번들 플러그인의 규칙 전체를 켜고, 걸리는 것을 구조적으로 고친다.

### 1. `.tflint.hcl`: 번들 규칙 전체를 켠다

번들 플러그인은 tflint v0.66.0에 든 tflint-ruleset-terraform v0.17.0이다(tflint `go.mod` 30행).

```hcl
plugin "terraform" {
  enabled = true
  preset  = "all"
}

rule "terraform_module_version" {
  enabled = true
  exact   = true
}

rule "terraform_module_pinned_source" {
  enabled = false
}

rule "terraform_documented_variables" {
  enabled = true
  unique  = true
}

rule "terraform_documented_outputs" {
  enabled = true
  unique  = true
}
```

- `config { disabled_by_default = true }`를 지운다. ruleset v0.17.0 `docs/configuration.md`: "The preset have higher priority than
  `disabled_by_default` and lower than each rule block". preset을 적으면 이 줄은 아무 일도 하지 않으므로 남겨 두면 읽는 사람을 헷갈리게 한다.
- `preset = "all"`을 적는다. ruleset `docs/rules/README.md`: "All rules are enabled by default, but by setting `preset = "recommended"`,
  you can enable only the rules marked "Recommended"". `plugin` 블록을 적었으므로 지금도 preset이 없으면 전체가 켜진다(아래 K3 실측).
  그래도 기본값에 기대지 않고 명시한다. tflint `tflint/config.go` 526~536행은 `plugin` 블록이 없을 때 recommended를 붙이므로,
  블록이나 기본값이 바뀌면 조용히 줄어들 수 있기 때문이다.
- `terraform_module_pinned_source`는 계속 끈다. T206 4절 결정이다. 모듈 출처는 `terraform modules -json` 검사가 중첩까지 맡고,
  두 규칙이 같은 입력을 다르게 판정한다. preset all이면 이 규칙이 다시 켜지므로 rule 블록으로 명시해서 끈다.
- 문서화 규칙 두 개에 `unique = true`(v0.17.0 옵션, 기본 false)를 둔다. ruleset `docs/rules/terraform_documented_variables.md`
  "Duplicated descriptions are usually copy-paste leftovers that document a different variable." 설명은 각자의 목적을 말해야 하므로
  복사한 설명을 막는다.
- rule 블록에는 `enabled`가 필수다. tflint v0.66.0 `tflint/config.go` 118행 `Enabled bool \`hcl:"enabled"\``(optional 아님).
- rule 블록은 preset보다 우선한다. ruleset v0.17.0 `terraform/ruleset.go` ApplyConfig: `--only` > rule 블록 > preset >
  `disabled_by_default`. 그래서 문서화 두 규칙과 `terraform_module_version`은 preset 값과 상관없이 켜진다(아래 K1 실측).
- CI 실패 판정: tflint v0.66.0 `cmd/inspect.go` 75행은 이슈가 있고 `exceedsMinimumFailure`가 참이면 종료 코드 2(`ExitCodeIssuesFound`)를 낸다.
  279~303행 `exceedsMinimumFailure`는 `--minimum-failure-severity`가 비어 있으면 무조건 참이다.
  문서화 규칙의 심각도는 NOTICE(`rules/terraform_documented.go` 45행 Severity)지만 CI 단계 `tflint --format=compact`를 실패시킨다(아래 첫 실행).

### 2. `main.tf`: 진입점에 모듈 호출을 모은다

- `network.tf`의 `data "aws_availability_zones" "available"`·`locals`·`module "vpc"`와 `eks.tf`의 `module "eks"`·
  `module "aws_lb_controller_identity"`·`module "external_secrets_identity"`를 **글자 그대로**(기존 주석 포함) `main.tf`로 옮기고
  두 파일을 지운다. `main.tf` = `network.tf` + 빈 줄 + `eks.tf`이다(로컬에서 `diff`로 같음 확인).
- 같은 모듈 안에서 파일만 옮긴 것이므로 리소스·모듈 주소는 바뀌지 않는다. Terraform "Files and Directories"
  (https://developer.hashicorp.com/terraform/language/files): "A module is a collection of .tf and/or .tf.json files kept together in a directory.",
  "Terraform evaluates all of the configuration files in a module, effectively treating the entire module as a single document.",
  "Separating various blocks into different files is purely for the convenience of readers and maintainers" … "has no effect on the module's behavior."
- 빈 `main.tf`를 두는 방법은 택하지 않는다. 규칙만 통과시키는 형식적 해결이고, 문서가 말하는 "진입점 + 중첩 모듈 호출"이 아니다.

### 3. 변수 6개·출력 6개에 설명을 단다

설명은 그 값이 실제로 쓰이는 곳에서 옮긴 사실만 적는다.

| 블록 | 설명 | 근거 |
| --- | --- | --- |
| `variable.kubernetes_version` | EKS 클러스터의 쿠버네티스 버전 | `main.tf` `module.eks` `kubernetes_version` |
| `variable.node_min_size` | 관리형 노드 그룹의 최소 노드 수. 노드 그룹을 처음 만들 때 원하는 노드 수(desired_size)도 이 값으로 둔다 | `main.tf` `eks_managed_node_groups.default` `min_size`·`desired_size`. 모듈 v21.30.2 `modules/eks-managed-node-group/main.tf` 575~579행 `lifecycle.ignore_changes = [scaling_config[0].desired_size]`라 만든 뒤의 desired_size 변경은 적용되지 않는다 |
| `variable.node_max_size` | 관리형 노드 그룹의 최대 노드 수 | 같은 블록 `max_size` |
| `variable.db_instance_class` | RDS PostgreSQL 인스턴스 클래스 | `data-stores.tf` `aws_db_instance.postgres` `instance_class` |
| `variable.redis_node_type` | ElastiCache Redis 노드 타입. 복제 그룹의 노드 2개에 같이 쓴다 | `data-stores.tf` `aws_elasticache_replication_group.redis` `node_type`·`num_cache_clusters = 2` |
| `variable.argocd_chart_version` | Argo CD Helm 차트(argo-cd) 버전. 올리면 CI의 kustomize 버전을 차트 appVersion의 Argo CD에 맞춘다(docs/operations/deployment.md) | `addons.tf` `helm_release.argocd` `version`, `deployment.md` "BFF Pod 종료 시간" 마지막 문단 |
| `output.region` | aws eks update-kubeconfig의 --region, production overlay의 \<REGION\>, GitHub 저장소 변수 AWS_REGION | `deployment.md` "AWS 첫 배포" 2·3·4단계, `.github/workflows/images.yml` 46행 `aws-region: ${{ vars.AWS_REGION }}` |
| `output.account_id` | production overlay의 \<ACCOUNT_ID\>, GitHub 저장소 변수 AWS_ACCOUNT_ID | 같은 절 3·4단계 |
| `output.cluster_name` | aws eks update-kubeconfig의 --name | 같은 절 2단계 |
| `output.ecr_repositories` | 이미지 이름별 ECR 저장소 URL | `registry.tf` `aws_ecr_repository.app`(`for_each` 이미지 이름) |
| `output.bff_secret_name` | BFF 비밀을 담은 Secrets Manager 이름. environment가 production이면 production ExternalSecret의 extract key와 같다 | `secrets.tf` `aws_secretsmanager_secret.bff` 이름 `tooday/${var.environment}/bff`, `deploy/k8s/overlays/production/external-secret.yaml` `dataFrom.extract.key`는 `tooday/production/bff` 고정 |
| `output.web_origin` | 입력 변수 web_origin 그대로(참고용) | `variable.web_origin` 설명 "(참고용 출력)" |

### 바꾸지 않은 것

- `.github/workflows/test.yml`의 `Lint (tflint)` 단계(`tflint --format=compact`)는 그대로다. 같은 회차 T214가 test.yml을 바꾼다.
- `docs/operations/deployment.md`·README는 그대로다. `eks.tf`·`network.tf`를 가리키는 문장은 완료 태스크 문서(T204 등)의 기록뿐이다.
- `outputs.tf` 끝의 `data "aws_caller_identity" "current"`는 옮기지 않는다. 표준 구조는 중첩 모듈 호출만 main.tf에 두라고 하고,
  리소스·data는 여러 파일로 나눠도 된다고 한다.

### 한계

- tflint는 루트 모듈만 본다. 그리고 중첩 모듈 호출이 `main.tf`에 있는지는 어떤 규칙도 보지 않는다.
  `terraform_standard_module_structure`(ruleset v0.17.0 `rules/terraform_standard_module_structure.go` checkFiles·checkVariables·checkOutputs)는
  `main.tf`가 있는지, 변수·출력이 `variables.tf`·`outputs.tf`에 있는지만 본다. 모듈 호출을 다른 파일에 새로 둬도 통과한다(다음 후보).
- tflint 버전을 올리면 번들 ruleset의 새 규칙이 preset all로 자동으로 켜진다. 의도한 동작이다(이후 PR도 새 규칙을 지킨다).
  Dependabot은 `TFLINT_VERSION`을 올리지 않으므로 수동으로 올린다(T204).
- `terraform_module_pinned_source`를 끄는 rule 블록은 어떤 검사로도 고정되지 않는다. 그래도 막는 범위는 줄지 않는다.
  이 규칙은 git·mercurial 출처만 보고(ruleset `docs/rules/terraform_module_pinned_source.md`), git·hg 출처는 `Module sources (terraform modules -json)`
  단계(T206)가 ref·rev 값과 상관없이 거부한다(T206 작업 로그 C2, vpc `git::…?ref=v6.9.0`: tflint 통과, init 성공, 검사 실패,
  https://github.com/load28/tooday/actions/runs/50269650233/job/155048435839). 블록을 지우면 달라지는 것은 이 규칙의 기본 설정
  (`style = "flexible"`)에 걸리는 git·hg 출처가 tflint 단계에서 먼저 실패하는 것 하나다(아래 작업 로그 K2).
- `terraform-config-inspect` JSON에는 `locals`가 없다. `locals` 이동은 `terraform validate`·`terraform test` 통과로 확인한다.

## 완료 기준

- [x] 새 설정으로 CI를 먼저 돌려 실제 이슈 목록을 남긴다(아래 작업 로그, 13건)
- [x] 옮기기 전후 `terraform-config-inspect --json` 출력이 `pos`(파일·줄)만 다르고 같다(CI)
- [x] 변이 M1~M9가 각자 해당 규칙 하나로 tflint를 실패시킨다(CI)
- [x] `preset = "recommended"`(K1)에서 M4·M6·M8만 통과하고 나머지는 같은 규칙으로 실패한다(CI)
- [x] K2(pinned_source 블록 삭제)·K3(preset 줄 삭제)·K4(`disabled_by_default = true` 추가)는 지금 설정을 통과시키고, K3·K4에서 M1~M9는 모두 실패한다(CI)
- [x] 최종 `terraform` job 모든 단계 초록(fmt·tflint·init·module sources·version floor·validate·test)
- [x] 임시 커밋은 되돌려 main 대비 diff에 없다

## 대화 기록

> **사용자**: 한회차 더하자

## 작업 로그

- 2026-12-19: ruleset v0.17.0 소스(`terraform/ruleset.go`, `rules/preset.go`, `rules/terraform_documented.go`,
  `rules/terraform_standard_module_structure.go`)와 tflint v0.66.0 `tflint/config.go`로 설정 우선순위와 rule 블록 필수 속성을 확인했다.
  설계 대비 정정 두 가지(K1에서 M1·M2는 rule 블록 때문에 계속 실패, rule 블록에 `enabled = true` 필수)를 아키텍처가 받아들였다.
  작업 환경에는 terraform·tflint·Go를 설치하지 않았고 모든 실측은 PR #227 CI로 했다.
- 2026-12-19: 첫 실행(d506297, `.tflint.hcl`만 바꿈). `Lint (tflint)` 단계가 13건으로 실패했다. T204 R1과 같은 13건이다.
  `outputs.tf`: `region`·`account_id`·`cluster_name`·`ecr_repositories`·`bff_secret_name`·`web_origin` 설명 없음(documented_outputs NOTICE 6),
  `variables.tf`: `kubernetes_version`·`node_min_size`·`node_max_size`·`db_instance_class`·`redis_node_type`·`argocd_chart_version`
  설명 없음(documented_variables NOTICE 6), `main.tf:1:1` "Module should include a main.tf file as the primary entrypoint"
  (standard_module_structure WARNING 1). 그 밖의 규칙(naming_convention·unused_declarations·typed_variables 등)은 0건이다.
  https://github.com/load28/tooday/actions/runs/50436902658/job/155623619268
- 2026-12-19: 이동(22e3d18)·설명(bc0bc02) 뒤 임시 단계(265804f)로 이동 증명. 같은 run에서 d506297과 22e3d18을 worktree로 꺼내
  config-inspect(75d64de)를 돌렸다. `pos`를 지운 JSON은 diff가 없고, 원본 diff는 `pos` 다섯 곳뿐이다.
  `data.aws_availability_zones.available` network.tf:1 → main.tf:1, `module.vpc` network.tf:11 → main.tf:11,
  `module.eks` eks.tf:1 → main.tf:37, `module.aws_lb_controller_identity` eks.tf:40 → main.tf:76,
  `module.external_secrets_identity` eks.tf:56 → main.tf:92. 같은 run에서 tflint 0건, validate·test 초록.
  https://github.com/load28/tooday/actions/runs/50437236411/job/155624708255
- 2026-12-19: 임시 단계(af295cb)로 변이 41개. 단계가 `deploy/terraform`을 변이마다 따로 복사해 바꾸고 그 안에서 `tflint --format=compact`를
  돌려, 종료 코드와 출력에 나온 규칙 이름 집합을 기대값과 비교했다(실패 기대 = 종료 코드 2이고 규칙이 정확히 하나).
  - 변이 없음: 종료 0.
  - M1 `node_max_size` 설명 삭제 → documented_variables. M2 `region` 출력 설명 `""` → documented_outputs.
    M3 `db_instance_class` 설명을 `redis_node_type` 설명과 같게 → documented_variables(unique). M4 `kubernetes_version` 변수를 main.tf로 →
    standard_module_structure. M5 쓰이지 않는 변수 → unused_declarations. M6 `// probe` 주석 → comment_syntax.
    M7 `kubernetes_version`의 `type` 삭제 → typed_variables. M8 main.tf를 eks.tf로 이름 바꿈 → standard_module_structure.
    M9 eks 모듈 버전 `~> 21.30` → module_version(exact, 바꾸지 않은 쪽).
  - K1 `preset = "recommended"`: 변이 없음 통과. M4·M6·M8 통과(standard_module_structure·comment_syntax는 recommended에 없고 rule 블록도 없음).
    M1·M2·M3은 rule 블록 때문에, M5·M7·M9는 recommended에 들어 있어 같은 규칙으로 실패. preset all이 M4·M6·M8을 지킨다.
  - K2 pinned_source 블록 삭제: 지금 설정은 통과한다. 이 규칙은 git·mercurial 출처만 본다(ruleset `docs/rules/terraform_module_pinned_source.md`
    "Disallow specifying a git or mercurial repository as a module source without pinning to a version."). 지금 출처는 모두 레지스트리다.
    이 블록은 git·hg 출처가 들어왔을 때 **어느 단계가 먼저 거부하는지만** 바꾼다. 블록이 없을 때 이 규칙이 거는 조건은
    ruleset v0.17.0 `rules/terraform_module_pinned_source.go`에 있다. 기본 설정은 `style = "flexible"`, 기본 브랜치는
    master·main·default·develop이다(Check 60~61행). checkModule(145~157행)은 `ref`가 있으면 그 값을, 없고 `rev`가 있으면 그 값을
    checkRevision으로 넘기고, 둘 다 없으면 "is not pinned"로 실패시킨다. checkRevision의 flexible(163~172행)은 값이 기본 브랜치 이름과
    같을 때만 실패시킨다. 그래서 블록을 지우면 ① `ref`·`rev`가 둘 다 없는 출처, ② 그 값이 기본 브랜치 이름인 출처가 tflint 단계에서
    먼저 실패한다. 기본 브랜치가 아닌 `ref`·`rev`를 단 출처(예: `?ref=v6.9.0`)는 블록과 상관없이 tflint를 통과하고
    `Module sources (terraform modules -json)` 단계가 거부한다(T206 작업 로그 C2, vpc `git::…?ref=v6.9.0`: tflint 통과, init 성공, 검사 실패,
    https://github.com/load28/tooday/actions/runs/50269650233/job/155048435839). ①·②도 블록이 있으면 module sources 단계가 거부한다.
    어느 경우든 최종 결과는 거부다. 그래서 이 블록은 안전을 떠받치지 않고,
    출처 판단을 module sources 검사 한 곳에 두는 T206 결정을 지키는 역할이다.
  - K3 `preset` 줄 삭제·K4 `config { disabled_by_default = true }` 추가: 지금 설정 통과, M1~M9 모두 같은 규칙으로 실패.
    plugin 블록이 있으면 preset 없이도 전체가 켜지고, preset은 `disabled_by_default`보다 우선한다는 소스 설명과 같다.
  - 결과 41개 모두 기대와 같다. 변이 스크립트와 전체 출력은 프로젝트 공유 폴더의 T215 작업 노트에 둔다.
    https://github.com/load28/tooday/actions/runs/50437437924/job/155625452026
- 2026-12-19: 임시 커밋 두 개를 되돌렸다. main 대비 diff는 `deploy/terraform`의 `.tflint.hcl`·`main.tf`(새)·`eks.tf`·`network.tf`(삭제)·
  `variables.tf`·`outputs.tf`, 이 문서, 인덱스 행뿐이다. 임시·되돌림 커밋은 squash 머지로 사라진다.
- 2026-12-19: 아키텍처 대조·리뷰 반영(원문 직접 확인). `node_min_size` 설명을 "처음 만들 때"로 좁혔다(EKS 모듈 v21.30.2
  `modules/eks-managed-node-group/main.tf` 575~579행 `ignore_changes = [scaling_config[0].desired_size]`). `region` 출력 설명에 GitHub 저장소 변수
  `AWS_REGION`을 더했다(`deployment.md` 4단계, `images.yml` 46행). `bff_secret_name` 출력 설명을 environment가 production일 때로 좁혔다
  (출력은 `tooday/${var.environment}/bff`, ExternalSecret은 `tooday/production/bff` 고정). K2 작업 로그를 블록이 바꾸는 것(거부하는 단계)으로
  고치고, 같은 내용을 한계 절에 T206 C2 실측 링크와 함께 적었다. 새 CI 변이는 돌리지 않았다(T206 C2 기존 실측 인용).
- 2026-12-19: 리뷰 R5 반영. 한계 절과 작업 로그 K2가 pinned_source 규칙이 걸리는 조건을 "ref 있음/없음"으로 나눈 것을 고쳤다.
  ruleset v0.17.0 `rules/terraform_module_pinned_source.go` checkModule·checkRevision을 직접 읽어, 기본 설정(flexible)에서는
  `ref`·`rev`가 둘 다 없거나 그 값이 기본 브랜치 이름일 때 실패한다고 적었다. 결론(최종 결과는 거부)과 T206 C2 인용은 그대로다.
