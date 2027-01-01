# 배포와 운영 (T062·T068·T069)

BFF·웹을 여러 Pod로 AWS EKS에 올리고 Argo CD로 배포한다. 로컬에서는 kind 클러스터로 같은 구조를 재현한다.

```
GitHub main ──(images.yml)──▶ ECR 이미지(커밋 SHA) ──▶ overlay newTag 커밋
                                                          │
                                         Argo CD가 동기화 ◀┘
                                                          ▼
 ALB ─┬─ app 호스트 ─▶ web Pod ×N ──(내부 http://bff:3002)──┐
      └─ api 호스트 ─▶ bff Pod ×N ◀───────────────────────────┘
                         │            │
                   RDS PostgreSQL   ElastiCache Redis(세션·레이트 리밋·SSE 신호·SSE 슬롯)
```

web Pod에서 bff Pod로 가는 내부 연결은 웹과 API의 호스트가 같은 구성에서만 쓴다. 운영처럼 다르면 쓰지 않는다(T394).

## 저장소 구성

| 경로 | 내용 |
| --- | --- |
| `apps/bff/Dockerfile`, `apps/web/Dockerfile` | 이미지. 빌드 컨텍스트는 저장소 루트 |
| `deploy/k8s/base` | 공통 매니페스트(Deployment·Service·HPA·PDB·마이그레이션 Job·NetworkPolicy) |
| `deploy/k8s/overlays/local` | kind용(클러스터 안 PostgreSQL·Redis, NodePort) |
| `deploy/k8s/overlays/production` | AWS용(ALB Ingress, External Secrets, 운영 설정) |
| `deploy/k8s/cluster` | 클러스터에 한 번 적용하는 공통 리소스 |
| `deploy/k8s/operations` | 소유자 운영 명령(`scripts/owner-command.ts`)이 그때그때 만드는 Job의 틀. Argo CD가 적용하지 않는다 |
| `deploy/argocd` | Argo CD 프로젝트·Application |
| `deploy/terraform` | AWS 인프라(VPC·EKS·RDS·ElastiCache·ECR·OIDC·Secrets Manager·애드온) |
| `.github/workflows/images.yml` | 이미지 빌드·푸시 + 운영 overlay 태그 갱신 |
| `.github/workflows/test.yml`의 `images` job | main에 머지될 때마다(필요하면 PR 브랜치에서 수동으로) 같은 Dockerfile로 두 이미지를 만들고 켜 본다("운영 이미지 켜 보기" 절) |
| `scripts/local-cluster.sh` | 로컬 kind 환경 |

## 로컬 분산 환경 (kind)

```bash
# 개발 서버(bun run dev)는 끈다 — kind가 호스트 3000·3002를 쓴다
scripts/local-cluster.sh up       # 클러스터 + metrics-server + BFF·웹 각 3 Pod
open http://localhost:3000        # 새로 고칠 때마다 다른 Pod가 응답할 수 있다
scripts/local-cluster.sh rollout  # 요청을 보내며 BFF 롤링 재시작 → 실패 응답 수
scripts/local-cluster.sh deploy   # 코드 변경 후 다시 빌드·배포
scripts/local-cluster.sh down
```

- 워커 2대에 존 라벨(`local-a`·`local-b`)이 있어 Pod가 두 노드에 나뉜다.
- `scripts/local-cluster.sh argocd`는 Argo CD를 설치하고 `deploy/argocd/local.yaml`을 등록한다.
  Argo CD는 GitHub의 main을 읽으므로 로컬 변경은 푸시해야 반영된다. 이미지는 `deploy`가 kind에 미리 적재한다.
- 로컬은 http라 `NODE_ENV=development`로 돈다. 대신 종료 drain·배포 전 마이그레이션·Redis 공유는 운영과 같게 켠다.

필요한 도구는 docker·kind·kubectl·bun이다(`rollout`은 curl도 쓴다). 쿠버네티스 마이너와 metrics-server·Argo CD 버전은 운영 설정을 따른다(T233).

| 구성요소 | 버전의 원천 | 로컬이 쓰는 방법 |
| --- | --- | --- |
| 쿠버네티스 | `scripts/ci/pinned-kubernetes-openapi.ts`의 버전(terraform job이 `kubernetes_version` 기본값과 같은지 확인한다) | `deploy/local/kind.yaml`의 노드 이미지. 마이너가 원천과 같아야 한다 |
| metrics-server | `deploy/terraform/metrics-server-values.yaml`의 `image.tag`에서 다이제스트를 뺀 태그 | `up`이 이 태그의 릴리스 `components.yaml`을 설치한다 |
| Argo CD | `deploy/terraform/argocd-values.yaml`의 `global.image.tag`에서 다이제스트를 뺀 태그 | `argocd`가 이 태그의 `manifests/install.yaml`을 설치한다 |

- 노드 이미지는 kind 릴리스가 만든 것을 태그와 다이제스트로 적는다. 지금 값은 kind v0.33.0의 v1.37.0 이미지다. 모든 노드가 같은 이미지여야 하고,
  다르거나 태그의 마이너가 원천과 다르면 `up`이 아무것도 만들지 않고 멈춘다.
- 실제로 뜨는 버전은 태그가 아니라 다이제스트가 정한다. 다이제스트가 태그의 버전과 같은지는 CI가 확인하지 않고, `up`이 뜬 노드의 버전을 태그와 비교한다.
  새로 만든 클러스터든 이미 있는 클러스터든 다르면 아무것도 설치하지 않고 멈춘다. `kind.yaml`의 태그와 다이제스트가 같은 이미지의 것인지 확인하고 `down`으로 지운 뒤 `up`으로 다시 만든다.
  로컬 DB는 클러스터와 함께 사라진다. `deploy`·`argocd`는 노드 버전을 확인하지 않는다.
- CI checks job의 `scripts/local-cluster.test.ts`는 저장소 값을 읽은 결과와, docker·kind·kubectl을 대역으로 바꿔 돌린 `up`·`deploy`·`argocd`의 설치 주소·종료 코드·임시 파일 정리를 확인한다.
  실제 클러스터는 띄우지 않는다.
- 클러스터 구성요소 가운데 운영과 같지 않은 것: 쿠버네티스 패치(노드 이미지는 kind가 만든 패치다), 설치 방법(Helm 차트가 아니라 릴리스 매니페스트), Argo CD의 Dex·Redis 이미지(매니페스트가 정한다).
  AWS Load Balancer Controller와 External Secrets는 로컬에 없다. 로컬에서 다이제스트로 고정한 것은 노드 이미지뿐이고 매니페스트와 그 안의 이미지는 태그로만 정한다.
  tfvars·`-var`로 운영의 `kubernetes_version`을 덮으면 로컬은 따라가지 않는다.

확인한 동작(2026-12-05): BFF 3 Pod 중 한 Pod에 연 SSE가 다른 Pod에서 만든 태스크 신호를 받는다(Redis pub/sub).
롤링 재시작 동안 초당 약 20개 요청 216개 중 실패 0개.

## 운영 이미지 켜 보기 (T244)

`test.yml`의 `images` job이 `apps/bff/Dockerfile`과 `apps/web/Dockerfile`로 이미지를 만들고, `scripts/ci/check-production-images.ts`가
배포와 같은 순서로 켜서 응답을 확인한다. 앞 단계가 실패하면 멈추고, 이유와 켠 컨테이너의 상태·로그를 찍는다.

1. BFF 이미지로 마이그레이션을 적용하고 앱의 로그인 계정 `tooday_app_1`을 만든다. 종료 코드가 0이다. 이 컨테이너는 소유자의 주소와 앱의 주소만 받는다.
2. BFF를 앱의 로그인 계정으로 켠다. `/ready`가 200이다. 소유자의 주소는 받지 않는다.
3. 웹을 켠다. `/robots.txt`가 200이고 공통 보안 헤더가 있다.
4. `/login`을 연다. 200이고, 문서의 헤더(공통 보안 헤더와 `Cache-Control: no-store`)와 CSP가 `security-headers.ts`가 만드는 값과 같고, 모든 스크립트가 그 nonce를 단다.
5. `Host`를 API의 호스트로 바꿔 `/login`을 연다. 4와 같다. 이때만 웹이 `BFF_INTERNAL_URL`로 사용자를 묻는다(T394).
6. `/login`의 문서가 부르는 스크립트와 스타일을 `br`과 `gzip`으로 받는다. 200이고 공통 보안 헤더가 있다. 원본이 1,024바이트 이상이면 요청한 `Content-Encoding`과 `Vary: Accept-Encoding`이 붙는다(T346).
7. BFF를 SIGTERM으로 끈다. 종료 코드가 0이다.
8. `/login`을 다시 연다. 4와 같다. 운영처럼 호스트가 다르면 BFF가 꺼져도 문서가 온다.
9. `Host`를 API의 호스트로 바꿔 `/login`을 다시 연다. 500이고, 오류 문서의 헤더와 CSP도 4와 같다.
10. 웹을 SIGTERM으로 끄고 로그를 본다. 종료 코드가 0이고, `ssr_route_failed`가 한 줄이고 `failedRouteId`가 `/_public`이다.

컨테이너는 `deploy/k8s/base`와 같은 사용자·읽기 전용 루트·권한으로 켠다. 포트, 준비 확인 경로, 종료 유예 시간, 마이그레이션 명령도 같다.
이 값과 `images.yml`의 빌드 입력이 어긋나면 `scripts/ci/production-images.test.ts`가 실패한다.

보지 않는 것:

- ECR에 올라가는 이미지. 같은 Dockerfile로 `images.yml`이 다시 만든다.
- 문서가 직접 부르지 않는 파일의 압축. 화면을 옮길 때 불러오는 스크립트가 그렇다.
- 브라우저에서 도는 것(하이드레이션, 스크립트의 내용)과 로그인한 화면.
- Redis가 준비됐는지. `/ready`는 DB만 본다. Redis가 인증을 거절하면 BFF가 뜨지 않아 2에서 드러나지만(T263), 붙지 못하는 것은 드러나지 않는다. Redis 동작은 bff 테스트가 본다.
- RDS·ElastiCache의 TLS 연결, 메모리 제한, seccomp.

## AWS 첫 배포

1. **상태 버킷**: S3 버킷을 만들고(버전 관리·암호화) `deploy/terraform/backend.hcl`을 채운다.
2. **인프라**: Terraform 1.14 이상(`versions.tf`의 `required_version`. CI는 1.14.9로 검사하고, 그 버전이 하한과 같은 줄인지도
   CI가 확인한다(T213))으로 `deploy/terraform`에서
   ```bash
   cp terraform.tfvars.example terraform.tfvars   # web_origin, API 호스트(api_host), 경보를 받을 메일(operations_alert_emails) 등
   terraform init -backend-config=backend.hcl
   terraform plan -out tfplan && terraform apply tfplan
   aws eks update-kubeconfig --name "$(terraform output -raw cluster_name)" --region "$(terraform output -raw region)"
   ```
   비용이 드는 리소스: EKS 컨트롤 플레인, NAT 게이트웨이 3개, RDS(Multi-AZ), ElastiCache 2노드, 노드 그룹,
   CloudWatch Logs(컨테이너 로그를 모으고 보관하고 조회한 양). 로그가 NAT 게이트웨이를 지나는 양에도 비용이 붙는다.
   apply가 끝나면 적은 주소마다 AWS가 확인 메일을 두 통 보낸다(운영 리전의 토픽, us-east-1의 API 밖 점검 토픽). 둘 다 48시간 안에 링크를 누른다(아래 "운영 경보").
3. **자리표시자**: `deploy/k8s/overlays/production`의 `<ACCOUNT_ID>`·`<REGION>`·`<WEB_HOST>`·`<API_HOST>`·
   `<VPC_CIDR>`·`<ACM_CERTIFICATE_ARN>`·`<ALB_ACCESS_LOG_BUCKET>`(= `terraform output alb_access_log_bucket`)을
   Terraform 출력과 도메인 값으로 바꿔 커밋한다. `<VPC_CIDR>`은 `kustomization.yaml`과 `data-store-egress.yaml` 두 파일에 있다.
   ACM 인증서(두 호스트)와 DNS 레코드(ALB를 가리키는 CNAME/ALIAS)는 이 Terraform 밖에서 만든다.
4. **CI 변수**: GitHub 저장소 Variables에 `AWS_REGION`, `AWS_ACCOUNT_ID`,
   `AWS_IMAGE_PUSH_ROLE_ARN`(= `terraform output github_image_push_role_arn`)을 넣는다.
   main 보호 규칙이 있으면 `promote` 잡의 푸시를 허용하거나 PR 방식으로 바꾼다.
5. **첫 이미지**: Actions에서 Images 워크플로를 수동 실행한다 → overlay `newTag`가 커밋 SHA로 바뀐다.
6. **클러스터 공통 + Argo CD**:
   ```bash
   kubectl apply -f deploy/k8s/cluster/cluster-secret-store.yaml
   kubectl apply -f deploy/argocd/project.yaml -f deploy/argocd/production.yaml
   ```
   비공개 저장소면 Argo CD에 저장소 자격 증명을 먼저 등록한다.
7. **DB 연결 한도**: 마이그레이션 Job의 로그 `app_login_ready`에서 `connectionLimit × 2 + 11`이 `maxConnections × 0.8` 이하인지 본다([database.md](database.md)의 "연결 한도").
8. **나가는 길**: 아래 "Pod가 나갈 수 있는 곳" 절의 확인을 한다. 정책이 꺼져 있으면 오류 없이 모두 열려 있어, 해 보지 않으면 드러나지 않는다.

이후 배포는 main 병합만으로 이어진다: 이미지 빌드 → 태그 커밋 → Argo CD 동기화.

## 앱과 마이그레이션의 비밀 (T253)

Terraform이 Secrets Manager에 아래 비밀 둘을 만들고, External Secrets가 쿠버네티스 Secret으로 옮긴다. 첫 배포에서 따로 할 일은 없다.

| Secrets Manager | Secret | 받는 곳 | `DATABASE_URL`의 계정 |
| --- | --- | --- | --- |
| `tooday/production/bff` | `bff-secrets` | 앱은 전부. 마이그레이션 Job과 소유자 운영 명령의 Job은 `DATABASE_URL`만 `APP_DATABASE_URL`이라는 이름으로 | 앱의 로그인 계정 `tooday_app_1` |
| `tooday/production/bff-migrate` | `bff-migrate-secrets` | 마이그레이션 Job과 소유자 운영 명령의 Job(T257)만 | 표의 소유자(RDS 마스터) |

앱의 비밀번호는 한 곳에만 적는다. Job이 앱과 같은 키를 읽어 DB의 계정을 그 값에 맞추므로 둘이 어긋나지 않는다. 계정의 뜻과 규칙은 [database.md](database.md)의 "앱의 권한", 회전은 [침해 대응 런북 1.2](../security/incident-response.md#12-그-밖의-시크릿)에 있다.
앱의 비밀번호는 공백 없는 ASCII여야 한다. URL에서 뜻이 있는 글자(`@`, `/`, `%` 등)는 퍼센트로 적는다.

CI가 이 나눔을 지킨다.

- `scripts/ci/check-workload-secrets.ts`: 렌더한 production overlay와 `deploy/k8s/operations`에서 워크로드마다 비밀을 받는 자리 전체(모든 컨테이너와 initContainer의 환경, 볼륨, `imagePullSecrets`)가 정해 둔 목록과 같다. 워크로드나 비밀을 더하면 이 목록도 고친다.
- `scripts/ci/production-images.test.ts`: `base`의 앱 컨테이너와 Job 컨테이너의 `env`·`envFrom`, 두 ExternalSecret이 읽는 이름, 로컬 클러스터의 두 비밀.
- `scripts/ci/terraform-app-secrets.test.ts`: Terraform이 두 비밀에 쓰는 값의 계정과 위치(아래 "Terraform 상태와 비밀" 절).
- `terraform test`: External Secrets가 읽을 수 있는 비밀(아래 "External Secrets의 AWS 권한" 절).

**T256 전의 코드로 배포한 환경을 옮길 때**

배포한 환경이 아직 없어 돌려 보지 않았다. 네 값이 새로 쓰이는 것은 가짜 AWS에서 확인했다([T256](../tasks/T256-app-secrets-out-of-terraform-state.md)).

**아래 순서는 T256의 코드(커밋 `d1f9234`)로 끝까지 한 뒤, 아래 "T258 전의 코드로 배포한 환경을 옮길 때"로 간다.** 지금 코드를 바로 apply하면 소유자의 비밀번호도 함께 바뀐다. 비밀이 하나였던 환경(T253 전)은 앱이 소유자로 붙어 있어, 떠 있는 앱이 새 DB 연결을 열지 못한다.

1. 지금 버전의 id를 적어 두고(`aws secretsmanager list-secret-version-ids --secret-id tooday/production/bff`) `terraform apply`를 한다. `bff`의 네 값이 **모두 새 값으로 바뀐다.** 콘솔에서 회전한 값도, 더해 둔 `BFF_JWT_SECRET_PREVIOUS`도 없어진다. `DATABASE_URL`은 `tooday_app_1`의 주소가 된다. Redis에는 새 토큰이 더해지고 옛 토큰도 아직 통한다. 비밀이 하나였으면(T253 전) `bff-migrate`도 생긴다.
2. apply가 실패했다가 다시 돌려 끝났더라도, 새 토큰으로 Redis에 붙는지 확인한다(아래 "Redis 토큰 회전" 절의 2). `PONG`이 나오기 전에는 다음으로 가지 않는다.
3. 앱이 `tooday_app_1`로 돌고 있었으면 `tooday/production/bff`의 `DATABASE_URL`에서 사용자만 `tooday_app_2`로 바꾼다. 그대로 두면 Job이 옛 Pod가 쓰는 계정의 비밀번호를 바꿔, 새 Pod가 뜰 때까지 앱이 DB에 붙지 못한다.
4. `bff-secrets`를 새로 읽게 하고(아래 "JWT 서명 키 회전" 절의 `force-sync`) T253이 든 이미지를 배포한다. Job이 계정을 만들거나 맞춘 뒤 앱이 뜬다. 이미 그 이미지면 [침해 대응 런북 1.2](../security/incident-response.md#12-그-밖의-시크릿)의 "앱의 DB 계정 회전" 3과 4를 한다.
5. 옛 Pod가 모두 끝나면 옛 값을 막는다. 상태 버킷의 지난 버전에 남아 있을 수 있는 값이다.
   - Redis의 옛 토큰을 거둔다(아래 "Redis 토큰 회전" 절의 4).
   - 3에서 계정을 옮겼으면 `bun scripts/owner-command.ts drop-app-login tooday_app_1`로 옛 계정을 지운다(런북 1.2의 "앱의 DB 계정이 샜을 때" 2. T257이 든 이미지가 필요하다).

- 1부터 4까지 다른 배포와 재시작을 하지 않는다. 그 사이 새로 뜨는 Pod(HPA)는 새 비밀을 읽으면 DB에 붙지 못한다. 떠 있는 Pod는 옛 값을 그대로 쓴다.
- JWT 키가 한 번에 바뀌므로 [긴급 회전](../security/incident-response.md#11-액세스-토큰-서명-키-bff_jwt_secret)처럼 액세스 토큰이 401이 되고 웹과 앱이 다시 발급받는다.
- 이메일 해시 키도 바뀐다. 옮기기 전 로그의 `emailHash`는 옛 키로만 찾는다. 옛 키는 1에서 적은 id로 읽는다(`get-secret-value --version-id <id>`). 로그가 남는 120일 동안 필요할 수 있다.
- 1 뒤에 T253 전 이미지가 동기화되면 그 Job은 계정을 만들지 않는다. 새 Pod는 붙지 못하고 옛 Pod가 남는다. 새 이미지가 오면 풀린다.

**T258 전의 코드로 배포한 환경을 옮길 때**

1. `terraform apply`를 한다. 소유자의 새 비밀번호가 `db-owner`, RDS, `bff-migrate`에 함께 쓰이고 상태에서 옛 값이 없어진다. 계획에 `bff`의 버전이 나오면 멈춘다. `bff_migrate`가 있는데 `aws_db_instance.postgres`가 없으면 apply하지 않고 `db_owner_password_version`을 하나 올린다.
2. 런북 1.2의 [소유자의 비밀번호 회전](../security/incident-response.md#12-그-밖의-시크릿) 2와 3을 한다.

- 떠 있는 앱은 소유자의 비밀번호를 쓰지 않아 그대로 돈다.
- 옛 비밀번호는 상태 버킷의 지난 버전과 옮길 때의 계획 파일에 남는다. RDS가 더는 받지 않는 값이다.
- **T258을 되돌리면** 첫 apply가 `Provider produced inconsistent final plan`으로 실패하고 RDS만 새 비밀번호가 된다. 되돌린 코드로 그대로 한 번 더 apply하면 `bff-migrate`도 같아진다(가짜 AWS에서 쟀다). 그 뒤 위 2를 한다. 비밀번호는 다시 상태에 남는다.
  - 두 번째 계획에는 `bff_migrate`만 있고 RDS가 없다. 회전과 달리 이것이 맞다. 되돌린 코드는 상태에 적힌 비밀번호를 쓰기 때문이다.
  - 두 번째 apply에 `-replace=random_password.db`를 붙이지 않는다. 되돌린 런북의 회전 명령이지만, 붙이면 같은 오류로 또 실패한다.
  - 되돌린 뒤 7일 안에는 T258을 다시 적용하지 못할 수 있다. `db-owner`가 지워지는 중이라 같은 이름을 만들지 못할 것으로 본다(재지 않은 판단이다).

**되돌릴 때**

- 이미지 태그만 되돌리면 할 일이 없다. 옛 앱도 `tooday_app_1`로 뜨고, 필요한 권한은 T249가 정한 권한 안에 있다. 다만 옛 이미지의 Job은 계정을 맞추지 않으므로 이때는 회전하지 않는다.
- 매니페스트까지 되돌리면(T253 전체) Job이 `bff-secrets`로 돌아 앱의 계정으로 마이그레이션한다. 그래서 **먼저** `tooday/production/bff`의 `DATABASE_URL`을 `tooday/production/bff-migrate`의 값으로 바꾸고 `bff-secrets`를 새로 읽게 한 뒤 되돌린다. 바꾸지 않으면 밀린 마이그레이션이 있을 때 `permission denied`로 멈춘다.

### Terraform 상태와 비밀 (T256·T258)

Terraform이 만드는 비밀은 상태와 계획에 남지 않는다.

| 값 | 만든 뒤의 원본 |
| --- | --- |
| JWT 키, 이메일 해시 키, 앱의 DB 비밀번호 | `tooday/production/bff` |
| Redis 토큰 | `tooday/production/redis-auth`. Terraform이 여기에 먼저 쓰고, 쓴 버전을 다시 읽어 ElastiCache와 `bff`의 `REDIS_URL`에 준다. 클러스터는 이 비밀을 읽지 않는다 |
| 소유자의 DB 비밀번호 | `tooday/production/db-owner`. Redis 토큰과 같은 방법으로 RDS와 `bff-migrate`의 `DATABASE_URL`에 준다. 클러스터는 이 비밀을 읽지 않는다 |

값은 임시 자원(`ephemeral`)으로 만들어 [쓰기 전용 인자](https://developer.hashicorp.com/terraform/language/manage-sensitive-data/write-only)로만 넘긴다. Terraform은 값 대신 번호(`secret_string_wo_version`, `auth_token_wo_version`, `password_wo_version`)를 상태에 적고, 번호가 바뀔 때만 다시 쓴다. 그래서 콘솔이나 CLI로 회전한 값을 apply가 덮지 않는다.

- **`bff`의 `secret_string_wo_version`은 올리지 않는다.** 올리면 네 값이 모두 새로 바뀌고 회전 중인 `BFF_JWT_SECRET_PREVIOUS`도 없어진다. 값 하나를 바꿀 때는 `tooday/production/bff`를 직접 고친다.
- **계획에 `aws_secretsmanager_secret_version.bff`를 새로 만들거나 바꾼다고 나오면, 첫 배포와 위의 옮기기가 아닌 한 apply하지 않는다.** 네 값이 모두 바뀐다는 뜻이다. Terraform이 쓴 첫 버전이 지워졌을 때도 그렇게 나온다. Secrets Manager는 라벨이 없는 버전을 [100개가 넘으면 지운다](https://docs.aws.amazon.com/secretsmanager/latest/userguide/whats-in-a-secret.html).
- **실수로 apply해 네 값이 덮였으면** 바로 앞의 값은 `AWSPREVIOUS`로 남아 있다(`aws secretsmanager get-secret-value --secret-id tooday/production/bff --version-stage AWSPREVIOUS`). `bff`를 한 번 더 쓰면 이 라벨이 옮겨 가므로 그 전에 되돌린다.
- **plan과 apply를 돌리는 사람**은 `redis-auth`·`db-owner`의 `secretsmanager:GetSecretValue`와, `bff`·`bff-migrate`·`redis-auth`·`db-owner`의 `secretsmanager:ListSecretVersionIds`가 필요하다. 공급자는 쓰기 전용 비밀이 있는지를 버전 목록으로 확인한다.
- **소유자의 비밀번호는 콘솔이나 CLI로 바꾸지 않는다.** RDS, `db-owner`, `bff-migrate` 세 곳이 같아야 한다. 런북 1.2의 [소유자의 비밀번호 회전](../security/incident-response.md#12-그-밖의-시크릿)대로 번호를 올린다.
- **계획에 `aws_secretsmanager_secret_version.bff_migrate`가 있는데 `aws_db_instance.postgres`가 없으면 apply하지 않는다.** 앞의 apply가 RDS를 바꾸다 실패했다는 뜻일 수 있고, 그대로 apply하면 두 비밀번호가 어긋난다. `db_owner_password_version`을 하나 올려 다시 계획한다. 무슨 일로 apply하든 같다.
- **`TF_LOG=DEBUG`로 apply하지 않는다.** AWS에 보내는 요청이 로그에 원문으로 찍혀, 그때 쓰는 비밀이 모두 나온다. 켰으면 로그를 지우고 그 값을 회전한다.
- **상태 버킷은 계속 막아 둔다.** 비밀은 없지만 인프라의 구조가 모두 있고, T256과 T258 전의 코드로 배포했던 환경이면 지난 버전에 옛 비밀이 있다.
- **CI**: `scripts/ci/terraform-app-secrets.test.ts`가 진짜 aws 공급자를 가짜 AWS 서버(`scripts/fake-aws.ts`)에 붙여 `deploy/terraform/tests/with-fake-aws`를 돌린다. 서버가 받은 값과 Terraform 상태를 비교한다. 기본 `terraform test`는 이 폴더를 읽지 않는다.
  가짜 서버는 공급자가 지금 부르는 API만 답한다. 공급자를 올린 뒤 `InvalidAction`으로 실패하면 오류에 적힌 API를 더한다.
- **실제 AWS에서는 확인하지 못했다.**

### External Secrets의 AWS 권한 (T255)

External Secrets의 역할은 위 두 비밀의 `secretsmanager:GetSecretValue`만 할 수 있다. 역할, 정책, Pod Identity 연결을 모두 `deploy/terraform/external-secrets.tf`에 직접 적는다.
`terraform test`는 이 정책의 문장 전체를, `deploy/k8s/overlays/production/external-secret.yaml`이 읽는 비밀의 ARN과 비교한다. 한쪽에만 비밀을 더하면 실패한다.

- **비밀을 더할 때** 고칠 곳은 `secrets.tf`(비밀), `external-secrets.tf`(읽기 권한), overlay의 `external-secret.yaml`이고, 테스트 둘(`tests/external_secrets.tftest.hcl`, `scripts/ci/production-images.test.ts`)의 비밀 목록도 함께 고친다.
- **다음을 쓰려면 권한을 더해야 한다.** `dataFrom.find`, `metadataPolicy: Fetch`, `PushSecret`은 `GetSecretValue`가 아닌 API도 부른다. 비밀을 고객 관리 키로 암호화하면 그 키의 `kms:Decrypt`가 필요하다.
- **External Secrets 차트를 올릴 때** 비밀을 읽으며 부르는 API가 그대로인지 그 버전의 소스에서 확인한다. 지금 버전(3.0.0)에서 확인한 내용은 [T255](../tasks/T255-external-secrets-read-policy.md)에 있다.
- **권한이 모자라면** ExternalSecret이 Ready가 되지 않아 웨이브 -1에서 멈추고 옛 앱이 그대로 돈다.
- **실제 AWS에서는 확인하지 못했다.** 첫 배포에서 `kubectl get externalsecret -n tooday`로 두 ExternalSecret이 Ready인지 본다.
- **aws 공급자를 올린 뒤** 이 테스트가 속성 목록에서 실패하면, 늘어난 속성이 권한을 바꾸는지 보고 아니면 목록에 적는다. 역할, 정책, 연결, 두 비밀에 값이 있는 속성을 모두 비교하기 때문이다.
- **지금 CI가 보지 않는 것**
  - 이 역할에 다른 자원이나 콘솔로 정책을 하나 더 붙이는 것.
  - `external-secret.yaml`이 아닌 파일에 더한 ExternalSecret.
  - `deploy/k8s/cluster/cluster-secret-store.yaml`. 여기에 `prefix`를 넣으면 읽는 비밀의 이름이, `role`을 넣으면 필요한 권한이 달라진다.

## 클러스터 애드온 차트 버전 (T222)

Terraform의 `helm_release`(ALB 컨트롤러·External Secrets·metrics-server·Argo CD·Fluent Bit)는 모두 정확한 차트 버전으로 설치한다.
helm 공급자는 `version`이 없으면 저장소의 최신 차트를, `1.2`·`~1.2.3`·`>=1` 같은 값이면 그 제약을 만족하는 버전을 apply할 때마다 고른다.
정확한 버전은 `addons.tf`의 local `chart_version_pattern`(semver.org의 SemVer 2 정규식)에 맞는 문자열이다. 앞뒤 공백·`v` 접두·범위·와일드카드는 맞지 않는다.

- CI terraform job의 TFLint OPA 정책(`deploy/terraform/.tflint.d/policies/helm_release_version.rego`)은 루트 모듈의 모든 `helm_release`를 본다.
  `count`·`for_each`가 0이거나 정적으로 알 수 없어도 본다. `version`이 없거나 null이거나 정적으로 알 수 없거나 패턴에 맞지 않으면 실패한다.
  local이 없거나 정적으로 알 수 있는 올바른 정규식 문자열이 아니어도 실패한다.
  `TFLINT_OPA_TEST` 단계가 정책의 Rego 테스트를 돌리고, `scripts/ci/helm-release-version-policy.test.ts`가 실제 TFLint 러너에서 `count`·`for_each`·모듈 출력 행을 확인한다.
- `argocd_chart_version`은 tfvars로 덮을 수 있어 같은 local로 변수 validation을 둔다(`tests/chart_versions.tftest.hcl`).
- 정책은 변수의 기본값만 본다. tfvars·`-var`·`TF_VAR_` 값은 보지 못하므로, `helm_release`의 버전을 변수로 받으면 그 변수에도
  `can(regex(local.chart_version_pattern, var.<이름>))` validation을 둔다(지금은 `argocd_chart_version` 하나).
- helm 공급자는 세 경우에 `version`을 Helm에 넘기지 않는다: `chart`가 URL일 때(OCI 제외), 작업 폴더에 `chart` 값과 같은 경로의
  파일·폴더가 있을 때, `repository`가 로컬 경로일 때(terraform-provider-helm v3.3.0 `helm/resource_helm_release.go` 1343~1359행
  `useChartVersion`). 예를 들어 `deploy/terraform/metrics-server/`가 생기면 metrics-server 릴리스의 `version`이 조용히 무시된다. 정책은 이 경우를 보지 않는다.
- 그 밖에 보지 않는 것: 하위 모듈의 `helm_release`(지금 없다), 차트 서명·digest(`verify`를 쓰지 않는다), 클러스터 쿠버네티스 버전과 맞는지,
  그 버전이 저장소 index에 실제로 있는지. index에 같은 문자열이 없으면 Helm은 그 값을 `=` 제약으로 풀고, SemVer 우선순위는 빌드 메타데이터를
  무시하므로 `1.2.3+b1` 같은 다른 빌드가 깔릴 수 있다(helm v3.20.2 `pkg/repo/index.go` 183~223행, semver.org 10항). 지금 `index.yaml`을 쓰는 네 값은 index에 정확히 있다. Fluent Bit는 OCI 저장소라 index가 없고 차트 버전이 곧 태그다.
- 버전을 올릴 때: 저장소 `index.yaml`에서 프리릴리스가 아닌 버전을 고르고, 그 프로젝트 문서의 쿠버네티스 호환표와 차트 `kubeVersion`이
  `kubernetes_version`(지금 1.37)을 허용하는지 확인한다. 지금 버전을 고른 근거는 [T222](../tasks/T222-helm-release-exact-chart-versions.md)에,
  metrics-server는 [T229](../tasks/T229-metrics-server-0-9-upgrade.md)에 있다.
- 고른 차트의 appVersion이 그 마이너의 최신 패치보다 낮으면, 아래 세 조건을 모두 확인한 뒤 이미지 태그를 values 파일로 덮는다.
  차트 문서가 이미지 태그 덮어쓰기를 안내하고, appVersion 태그와 덮을 태그 사이의 배포 매니페스트 차이가 이미지(이름·태그)뿐이고, 그 이미지가
  공개 레지스트리에 올라가 있어야 한다. 지금은 metrics-server가 그렇다(차트 3.14.0의 appVersion은 0.9.0, 덮은 태그는 `v0.9.2`).
  태그 뒤에는 그 이미지의 다이제스트를 붙인다(아래 "이미지 다이제스트 고정" 절).
  `addons.tf`는 `deploy/terraform/metrics-server-values.yaml` 하나를 values로 넘기고, 태그는 이 파일에만 적는다. 변수가 아니라 파일의 리터럴이라 tfvars로 덮을 수 없다.
  고른 차트의 appVersion이 그 마이너의 최신 패치와 같아도 이 파일과 태그는 남긴다. 로컬 클러스터가 이 태그를 읽는다("로컬 분산 환경" 절).
  Argo CD는 아래 "Argo CD 버전" 절의 규칙을 따른다.
- 위 세 조건은 사람이 확인한다. 차트 appVersion과 덮은 태그의 마이너가 같고 태그의 패치가 더 낮지 않은지는 아래 "차트 appVersion과 이미지 태그 맞춤" 절의 검사가 확인한다. 덮은 값에 대해 `terraform test`는 metrics-server의 `values`가 `metrics-server-values.yaml`과 같고 `image.tag` 하나뿐이며
  그 태그가 `v<주>.<부>.<패치>@sha256:<64자>` 꼴이며 `set`·`set_list`·`set_sensitive`가 null인지만 본다. `set_wo`와 `postrender`는 아래 "Argo CD 지원 기간" 절과 같은 이유로 확인하지 않는다.

### Argo CD 버전 (T224·T228)

Argo CD는 차트 버전(`argocd_chart_version`, 지금 10.20.12)과 이미지 태그(`deploy/terraform/argocd-values.yaml`의 `global.image.tag`, 지금 `v3.6.7`과 그 다이제스트) 두 값으로 정한다.
`addons.tf` `helm_release.argocd`는 이 파일 하나를 values로 넘긴다. 태그는 변수가 아니라 파일의 리터럴이라 tfvars로 덮을 수 없다.
차트에서 Argo CD 이미지(`quay.io/argoproj/argocd`)를 쓰는 컨테이너와 `app.kubernetes.io/version` 라벨은 컴포넌트별 태그가 없으면 `global.image.tag`를 쓰고,
그것도 비었을 때만 차트 `appVersion`을 쓴다(차트 10.20.12 `templates/_common.tpl` `argo-cd.defaultTag`). Dex·Redis는 각자의 이미지 값을 쓴다.
CI는 아래 규칙 가운데 규칙 1의 지원 기간(아래 "Argo CD 지원 기간" 절)과 Tested versions에 `kubernetes_version`이 있는지, 규칙 5의 kustomize 버전(아래 "Argo CD 릴리스 원문과 버전 맞춤" 절),
차트 `appVersion`과 이미지 태그의 마이너가 같고 태그의 패치가 더 낮지 않은지(규칙 3·4의 일부, 아래 "차트 appVersion과 이미지 태그 맞춤" 절)를 확인한다.
조건을 만족하는 더 새 마이너가 있는지(규칙 1), 이미지 태그가 최신 패치인지(규칙 2), 그 마이너의 가장 새 차트인지(규칙 3), 두 태그 사이 매니페스트 차이(규칙 4), 업그레이드 노트(규칙 6)는 사람이 확인한다.

1. 마이너: Argo CD는 최신 마이너 세 개에만 패치를 낸다("Only the three most recent minor versions are eligible for patch releases", argo-cd `docs/developer-guide/release-process-and-cadence.md`).
   그 셋 중 설치 문서 Tested versions 표(`docs/operator-manual/tested-kubernetes-versions.md`)의 행에 `kubernetes_version`이 있는 마이너 가운데 가장 새 마이너를 고른다.
2. 이미지 태그: 그 마이너의 최신 패치 태그(argo-cd 저장소 `v<마이너>.<패치>`, 프리릴리스 제외)를 그 이미지의 다이제스트와 함께 `argocd-values.yaml`의 `global.image.tag`에 적는다(아래 "이미지 다이제스트 고정" 절).
3. 차트: argo-helm `index.yaml`에서 `appVersion`이 그 마이너이고 프리릴리스가 아닌 차트 중 가장 새 것. 차트 `appVersion`은 그 마이너의 최신 패치보다 낮을 수 있다.
   최신 마이너는 argo-helm이 새 차트를 계속 내지만 패치보다 늦을 수 있고(차트 10.20.12는 v3.6.6, 최신 패치는 v3.6.7), 최신이 아닌 마이너는 argo-helm이 upstream 최신 버전만 지원하고
   "we do not provide bug fixes or security patches for older versions"(argo-helm `README.md` "Version Support Policy")라 마지막 차트에서 멈춘다(3.5의 마지막 차트 10.11.7은 v3.5.7).
   같은 절 "For Users Unable to Upgrade"가 최신으로 올리지 못할 때의 방법으로 "Upgrade Helm Chart to the latest version for your minor version"과 "Override the image tag (`.global.image.tag`) to use a specific version"을 든다.
   그 예는 차트 버전의 마이너(v8.2.x)를 들지만, 여기서는 Argo CD 마이너를 바꾸므로 `appVersion`이 그 마이너인 마지막 차트로 적용한다(규칙 2·3).
   최신이 아닌 마이너에 머물면 Argo CD 이미지는 패치를 받지만, 그 마지막 차트 자체(템플릿, 차트가 고른 Dex·Redis 이미지)는 argo-helm의 수정을 더 받지 않는다.
4. 차트 `appVersion`과 이미지 태그가 다르면, 두 태그 사이 argo-cd `manifests/crds`·`manifests/install.yaml` 차이가 이미지 태그(와 우리 설정에 닿지 않는 값)뿐일 때만
   이미지 태그로 덮는다. 그 밖의 차이가 있으면 덮지 않고 설계부터 다시 한다. 차트 템플릿은 그 차트의 `appVersion` 매니페스트를 따르고,
   argo-helm도 이 방법에 대해 "This doesn't work all the time"이라고 적는다(같은 절).
5. kustomize: 그 이미지 태그의 argo-cd `hack/tool-versions.sh`가 적은 kustomize 버전(v3.6.7은 `KUSTOMIZE_VERSION`)과 kustomize 릴리스 `checksums.txt`의
   `linux_amd64` sha256으로 `.github/workflows/test.yml`의 `KUSTOMIZE_VERSION`·`KUSTOMIZE_SHA256`을 바꾼다(아래 "BFF Pod 종료 시간" 절).
   버전이 맞는지는 아래 "Argo CD 릴리스 원문과 버전 맞춤" 절의 검사가, 받은 바이너리의 sha256은 checks job의 kustomize 설치 단계가 확인한다.
6. 지금 마이너부터 목표 마이너까지 argo-cd `docs/operator-manual/upgrading/`의 마이너 노트를 모두 읽는다. 여러 마이너를 건너뛸 때도 사이의 노트를 모두 본다(같은 폴더 `overview.md`).

`argocd_chart_version`만 tfvars로 덮으면 이미지 태그는 `argocd-values.yaml` 값 그대로라 차트와 이미지가 어긋난다. 세 값(차트·이미지 태그·kustomize)은 함께 바꾼다.
차트를 바꾸면 `scripts/ci/pinned-helm-charts.json`의 `version`·`sha256`도 함께 바꾼다(아래 "차트 appVersion과 이미지 태그 맞춤" 절).
이미 배포된 클러스터는 같은 `terraform apply`(helm 공급자의 Helm 업그레이드)로 올린다. 3.2→3.3 노트의 ApplicationSet CRD 크기 문제는 Helm으로 올리는 경우 해당하지 않는다
("Users upgrading Argo CD manually using `helm upgrade` are not impacted by this change"). 지금 버전을 고른 근거와 3.5→3.6 노트 대조는 [T228](../tasks/T228-argocd-3-6-upgrade.md), 3.2→3.5 노트 대조는 [T224](../tasks/T224-argocd-3-5-upgrade.md)에 있다.

### Argo CD 지원 기간 (T227)

Argo CD는 최신 마이너 세 개에만 패치를 낸다. 그보다 오래된 마이너는 EOL이라 버그·보안 수정을 받지 못한다
("Only the three most recent minor versions are eligible for patch releases. Versions older than the three most recent minor versions are considered EOL and will not receive bug fixes or security updates.").
마이너는 분기마다 하나 나온다("A minor Argo CD release occurs four times a year, once every three months"). 출처는 argo-cd `docs/developer-guide/release-process-and-cadence.md`이다.

Security 워크플로의 `Argo CD version support` job(`scripts/ci/check-argocd-support.ts`)이 `deploy/terraform/argocd-values.yaml`의 `global.image.tag`(정확히 `v<주>.<부>.<패치>@sha256:<64자>`)에서 지금 마이너를 읽는다.
이 파일은 정확히 `global.image.tag` 하나만 가져야 한다. 차트는 컴포넌트별 태그(예: `server.image.tag`, `controller.image.tag`)를 `global.image.tag`보다 먼저 쓰므로(차트 10.20.12 `templates/argocd-server/deployment.yaml` 73행, `templates/argocd-application-controller/statefulset.yaml` 82행),
다른 값이 있으면 이 검사가 읽은 마이너와 실제로 깔리는 버전이 갈라질 수 있기 때문이다. Argo CD 설정 값이 더 필요해지면 이 검사의 범위부터 다시 정한다.
그리고 그 문서 "Schedule" 표에서 지금 마이너보다 새 마이너들의 General Availability 예정일을 읽는다. 원본은 `scripts/ci/pinned-argocd-release-schedule.ts`에 커밋 SHA와 sha256으로 고정한
argoproj/argo-cd 파일이고, job이 받아(`scripts/ci/fetch-argocd-release-schedule.ts`) sha256이 정확히 같을 때만 쓴다.
릴리스 태그가 아니라 기본 브랜치의 커밋으로 고정한다. 일정표는 기본 브랜치에서 고쳐지고 릴리스 태그의 사본에는 그 뒤 마이너 일정이 없을 수 있기 때문이다(예: v3.5.13 태그의 표는 v3.6까지라 3.5 판정에 필요한 3.7·3.8 행이 없다).

- PR·main 푸시(기준 `eol`): 오늘(UTC)이 지금 마이너보다 세 번째로 새 마이너의 GA 예정일이거나 그 뒤면 실패한다. 그날부터 지금 마이너는 최신 세 마이너 밖이다.
- 주간(월요일 00:00 UTC)·수동 실행(기준 `oldest`): 오늘이 두 번째로 새 마이너의 GA 예정일이거나 그 뒤면 실패한다. 그날부터 지금 마이너는 지원 마이너 중 가장 오래된 것이고, 다음 마이너 GA 때 패치가 끊긴다.
- 지금 마이너 행은 주·부 번호가 모두 같은 행이고, 더 새 마이너는 표의 행 순서가 아니라 (주, 부) 숫자 순으로 고른다(v3.10은 v3.9보다, v4.0은 v3.10보다 새것이다. 표에 v2.6과 v3.6이 함께 있다).
- 다음 경우에는 판정하지 않고 실패한다: 앞 세 머리 칸이 정확히 `Release` / `Release Candidate 1` / `General Availability`인 표가 정확히 하나가 아니거나,
  그 다음 줄이 머리 행과 칸 수가 같은 구분 행(칸마다 하이픈 하나 이상과 앞뒤 콜론만)이 아니거나, 표 행(구분 행 다음부터 빈 줄 전까지)의 칸이 셋보다 적거나,
  `Release` 칸이 `v<주>.<부>`가 아니거나, `General Availability` 칸이 "<요일>, <월 세 글자>[.] <일>, <연도>" 꼴의 실제 날짜가 아니거나 요일이 그 날짜와 다르거나,
  같은 릴리스 행이 둘이거나, 지금 마이너 행과 그보다 새 마이너 두 개가 표에 없을 때. values 파일이 객체 문서 하나가 아니거나, `global.image.tag` 말고 다른 키가 있거나, 태그가 위 꼴이 아닐 때도 실패한다.
  칸은 GFM 표처럼 이스케이프하지 않은 `|`로 나누고 앞뒤 `|`와 공백을 뺀다. `Release Candidate 1` 칸과 넷째 칸부터는 읽지 않는다.

지금 3.6은 3.8 GA 예정일인 2027-05-04부터 가장 오래된 지원 마이너가 되고, 3.9 GA 예정일인 2027-08-03부터 패치 지원이 끝난다.
그래서 지금은 두 기준 모두 통과하고, 주간 실행은 2027-05-04부터 실패한다. 실패하면 위 "Argo CD 버전" 절의 규칙대로 올린다.
원문은 "Actual release dates might differ from the plan by a few days"라고 적는다. 그래서 `eol` 판정일은 실제 EOL과 며칠 어긋날 수 있고, `oldest` 기준이 그 앞 한 분기의 여유다.
고정한 원본은 일정이 바뀌어도 따라가지 않는다. 새 커밋은 기본 브랜치에서 이 파일을 바꾼 가장 최근 커밋으로 고르고, 그 커밋의 파일 sha256이 기본 브랜치의 지금 파일과 같은지 확인한 뒤 커밋 SHA와 sha256을 함께 바꾼다.

terraform job의 `tests/chart_versions.tftest.hcl` `argocd_values_come_only_from_values_file` run은 plan에서 `helm_release.argocd`의 values가 하나뿐이고
그 `global.image.tag`가 `argocd-values.yaml`과 같으며 `set`·`set_list`·`set_sensitive`가 없는지(null) 확인한다. 셋은 values 위에 값을 덮어 파일과 실제 설치 값을 가르기 때문이다
(terraform-provider-helm v3.3.0 `docs/resources/release.md` 52·55·56행). 쓰기 전용 `set_wo`는 Terraform이 plan과 state에 값을 남기지 않아,
`postrender`는 렌더 결과를 외부 명령이 고쳐 plan에서 효과를 알 수 없어 확인하지 않는다. 차트·Dex·Redis 버전, Tested versions, 클러스터에 실제로 깔린 버전도 확인하지 않는다. Tested versions는 다음 절의 검사가 본다.

### Argo CD 릴리스 원문과 버전 맞춤 (T231)

Test 워크플로의 checks job(`scripts/ci/check-argocd-components.ts`)은 설치하는 Argo CD 태그의 원문이 적은 버전과 저장소 값이 맞는지 확인한다. 하나라도 다르면 실패하고, 두 판정의 오류를 모두 보인다.

- kustomize: argo-cd `hack/tool-versions.sh`의 `KUSTOMIZE_VERSION` 앞에 `v`를 붙인 값이, 같은 job이 production overlay 렌더에 쓰는 바이너리의 `kustomize version` 출력과 정확히 같아야 한다.
- 쿠버네티스: argo-cd `docs/operator-manual/tested-kubernetes-versions.md` 표에서 설치한 마이너와 정확히 같은 행에 `scripts/ci/pinned-kubernetes-openapi.ts`의 버전이 있어야 한다.
  terraform job이 이 버전과 `kubernetes_version` 기본값이 같은지 확인한다(T223).
- 다음 경우에는 판정하지 않고 실패한다: `KUSTOMIZE_VERSION=`으로 시작하는 줄이 하나가 아니거나 그 줄 전체가 `KUSTOMIZE_VERSION=<주>.<부>.<패치>`가 아닐 때(이름이 다른 태그 포함),
  머리 칸이 `Argo CD version` / `Kubernetes versions` 둘뿐인 표가 하나가 아니거나, 머리 다음 줄이 칸 수가 같은 구분 행이 아니거나, 설치한 마이너 행이 하나가 아니거나, 그 행의 칸이 둘이 아니거나,
  둘째 칸이 쉼표로 나눈 `v<주>.<부>` 목록이 아닐 때.

태그는 `argocd-values.yaml`에만 적는다. job은 이 태그로 두 원문의 주소를 만들어 받고(`scripts/ci/fetch-argocd-release-files.ts`), `scripts/ci/pinned-argocd-release-files.ts`에 고정한 sha256과 정확히 같을 때만 쓴다.
태그를 바꿨을 때 두 원문이 그대로면 고정 파일은 고칠 것이 없다. 원문이 달라졌으면 받기 단계가 실패한다. 그때는 새 태그의 원문을 읽고, kustomize 버전(규칙 5)과 `kubernetes_version`(규칙 1)을 맞춘 뒤 고정 파일의 sha256을 새 원문의 값으로 바꾼다.

tfvars·`-var`로 덮어쓴 쿠버네티스 버전과 클러스터에 실제로 깔린 Argo CD·쿠버네티스 버전은 확인하지 않는다.

### 차트 appVersion과 이미지 태그 맞춤 (T235)

이미지 태그를 덮는 두 릴리스(Argo CD, metrics-server)는 차트 템플릿과 이미지의 버전이 따로 정해진다. Test 워크플로가 둘이 맞는지 확인한다.
차트 `appVersion`과 덮은 이미지 태그의 주·부 번호가 같고, 태그의 패치가 `appVersion`보다 낮지 않아야 한다. 패치는 숫자로 비교한다(9 < 10). 하나라도 틀리면 실패하고, 두 차트의 판정 오류를 모두 보인다.

- `appVersion`은 차트 저장소의 `index.yaml`이 가리키는 차트 묶음(`.tgz`)의 `<차트>/Chart.yaml`에서 읽는다. checks job이 차트 프로젝트의 GitHub 릴리스에서 묶음을 받고(`scripts/ci/fetch-helm-charts.ts`),
  `scripts/ci/pinned-helm-charts.json`에 고정한 sha256과 정확히 같을 때만 쓴다. 판정은 `scripts/ci/check-helm-charts.ts`가 한다.
- 이미지 태그는 `argocd-values.yaml`의 `global.image.tag`와 `metrics-server-values.yaml`의 `image.tag`에서 읽는다.
- 고정 파일의 `repository`·`chart`·`version`이 Terraform이 까는 두 릴리스와 같은지는 terraform job의 `tests/chart_versions.tftest.hcl` `helm_releases_match_pinned_charts` run이 plan에서 확인한다.
- 다음 경우에는 판정하지 않고 실패한다: 묶음에 객체 문서 하나로 된 `<차트>/Chart.yaml`이 없거나, 그 `name`·`version`이 고정 값과 다르거나, `appVersion`이 `<주>.<부>.<패치>`(앞의 `v`는 있어도 없어도 된다)가 아니거나
  (프리릴리스·빌드 메타데이터·앞자리 0 포함), values 파일이 그 태그 하나만 가진 객체 문서 하나가 아니거나, 태그가 `v<주>.<부>.<패치>@sha256:<64자>` 꼴이 아닐 때. `appVersion`과는 다이제스트를 뺀 태그를 비교한다.

차트를 바꿀 때는 저장소 `index.yaml`에서 그 버전의 `digest`를 찾고, `urls`의 묶음을 받아 sha256이 그 `digest`와 같은지 확인한 뒤 고정 파일의 `version`과 `sha256`을 함께 바꾼다.
한쪽만 바꾸면 terraform job이나 받기 단계가 실패한다.

확인하지 않는 것: tfvars·`-var`로 덮은 차트 버전, Helm이 apply할 때 받는 묶음이 고정한 묶음과 같은지(저장소·차트·버전의 이름이 같은 것까지만 본다),
고정한 묶음의 주소(`scripts/ci/helm-charts.ts`)가 그 `repository`의 `index.yaml`이 가리키는 주소인지(차트를 바꿀 때 위 절차로 사람이 확인한다), 그 마이너의 최신 패치·최신 차트인지, 두 태그 사이의 매니페스트 차이.
다른 릴리스의 이미지 태그를 새로 덮으면 고정 파일, `scripts/ci/helm-charts.ts`의 표, 위 run에 그 릴리스를 직접 더해야 한다. 고정 파일에만 더하고 표나 run에서 빠뜨리면 CI가 실패한다. ALB 컨트롤러와 External Secrets는 태그를 덮지 않아 대상이 아니다.

### 이미지 다이제스트 고정 (T237)

태그는 나중에 다른 이미지를 가리킬 수 있고 다이제스트는 바뀌지 않는다("Tags can be moved to point to different images, but digests are fixed", kubernetes/website `content/en/docs/concepts/containers/images.md`).
그래서 이미지 태그를 덮는 두 릴리스(Argo CD, metrics-server)는 values 파일의 태그 한 줄에 `v<주>.<부>.<패치>@sha256:<64자>`로 둘을 함께 적는다. 노드는 이미지를 받을 때 다이제스트만 쓴다("Only the digest will be used for pulling", 같은 문서).
두 차트에는 다이제스트를 따로 받는 값이 없고 `<저장소>:<태그>`로 그대로 잇는다(argo-cd 10.20.12 `templates/argocd-server/deployment.yaml`, metrics-server 3.14.0 `templates/_helpers.tpl` `metrics-server.image`).

실제로 깔리는 것은 다이제스트의 이미지라, 태그만 올리고 다이제스트를 그대로 두면 옛 이미지가 깔린다. Test 워크플로의 checks job(`scripts/ci/check-image-digests.ts`)이 둘이 같은 이미지인지 확인한다.

| 값 | 원천 |
| --- | --- |
| 태그와 다이제스트 | `argocd-values.yaml`의 `global.image.tag`, `metrics-server-values.yaml`의 `image.tag`. 다이제스트가 없거나 꼴이 틀리면 이 태그를 `scripts/ci/image-tag.ts`로 읽는 CI 검사가 실패한다. terraform test는 metrics-server의 꼴만 본다 |
| 이미지 저장소 | sha256으로 고정한 차트 묶음의 `<차트>/values.yaml`. values 파일은 태그 하나만 가질 수 있어 저장소를 덮지 못한다 |
| 태그가 가리키는 이미지 | 레지스트리의 `/v2/<이름>/manifests/<태그>`. 토큰 없이 이미지마다 한 번 받는다 |

받은 내용의 sha256이 적은 다이제스트와 정확히 같아야 통과한다. 매니페스트의 다이제스트는 그 내용의 sha256이다. 두 태그 모두 여러 아키텍처를 묶은 목록을 가리키므로 한 아키텍처의 다이제스트를 적으면 실패한다.
실패하면 두 이미지의 오류를 모두 보인다. 재시도하거나 건너뛰지 않는다.

- `sha256이 정확히 …이어야 한다(지금: …)`: 태그와 다이제스트가 다른 이미지의 것이거나 레지스트리의 태그가 옮겨졌다. 태그가 옮겨지면 관계없는 PR도 실패한다. 다이제스트를 새 값으로 바꾸기 전에 왜 옮겨졌는지부터 확인한다.
- `HTTP <상태>로 받지 못했다`·`받을 수 없다`: 비교하지 못했다. 404면 태그가 레지스트리에 있는지 확인하고, 그 밖에는 레지스트리 장애나 요청 한도이니 실패한 job을 다시 돌린다.

태그를 바꿀 때는 `docker buildx imagetools inspect <이미지>:<태그>`가 맨 위에 보이는 `Digest`를 함께 적는다. 그 아래 `Manifests`에 나오는 아키텍처별 다이제스트가 아니다.

Argo CD 차트는 태그를 `app.kubernetes.io/version` 라벨에도 쓴다. 라벨에 쓸 수 없는 글자를 `-`로 바꾸고 63자로 잘라 `v3.6.7-sha256-a7a33ec4…`로 보인다(`templates/_common.tpl`).
이 값을 처음 적용할 때와 다이제스트를 바꿀 때 Argo CD Pod 전부와 metrics-server Pod가 한 번 다시 뜬다. Dex Pod는 init 컨테이너가 Argo CD 이미지를 쓰고, 이미지가 그대로인 Redis Pod도 라벨이 Pod 템플릿에 들어가 다시 뜬다. Service와 Deployment의 셀렉터는 이 라벨을 쓰지 않는다.

확인하지 않는 것: 다이제스트를 적을 때 이미 바뀐 태그였는지(서명을 확인하지 않는다), Dex·Redis 이미지와 ALB 컨트롤러·External Secrets·Fluent Bit 이미지(차트가 고른 태그 그대로다), 클러스터에 실제로 뜬 이미지, 로컬 클러스터의 이미지.
검사는 Argo CD 차트의 저장소를 `global.image.repository`에서만 읽는다. 템플릿은 컴포넌트별 `image.repository`·`image.tag`의 기본값이 있으면 그것을 먼저 쓴다. 차트 10.20.12에서는 Argo CD 이미지를 쓰는 컴포넌트의 두 값이 모두 비어 있다. 차트를 바꿀 때 사람이 확인한다.
레지스트리에서 그 이미지가 지워지면 새 노드는 받지 못한다.

## 동기화 순서

Argo CD sync wave: 설정·비밀(-1, ExternalSecret 포함) → 마이그레이션 Job(0, Sync 훅) → Deployment(1).
Job이 실패하면 동기화가 멈춰 새 코드가 나가지 않는다. 스키마 변경 규칙은 [db-migrations.md](../conventions/db-migrations.md).

CI(`scripts/ci/check-argocd-sync-order.ts`)는 렌더한 production 매니페스트에서 이 순서를 확인한다(T218).
단계 표(설정·비밀 `v1` `ConfigMap`·`Secret`·`external-secrets.io/v1` `ExternalSecret` → 마이그레이션 `batch/v1` `Job` → 앱 `apps/v1` `Deployment`)의 단계마다 리소스가 하나 이상 있고,
이웃 단계의 모든 쌍에서 앞 단계 웨이브가 엄격히 작으며(웨이브 주석이 없으면 0), Job은 `argocd.argoproj.io/hook: Sync`이고 나머지 단계는 `argocd.argoproj.io/hook` 주석이 없어야 한다(`helm.sh` 훅 주석은 같은 job의 T216 검사가 거부한다).
워크로드 종류(`Deployment`·`ReplicaSet`·`StatefulSet`·`DaemonSet`·`Job`·`CronJob`·`Pod`·`ReplicationController`)나 단계 종류 이름이 단계 표의 apiVersion·kind와 다르면 실패한다.
그 밖의 종류(Service·HPA·PDB·NetworkPolicy·Ingress·Namespace)의 웨이브, 같은 웨이브 안 순서, 클러스터에서 바꾼 리소스는 확인하지 않는다.

CI(`scripts/ci/check-workload-config-references.ts`)는 같은 렌더에서 모든 파드 템플릿(위 워크로드 종류)의 ConfigMap·Secret 참조가 렌더 안의 대상으로 풀리는지도 확인한다(T220).
`containers`·`initContainers`의 `envFrom`·`env[].valueFrom`, 파드의 `volumes`(configMap·secret·projected)와 `imagePullSecrets`가 가리키는 이름이
같은 namespace의 `v1` `ConfigMap`·`Secret` 또는 ExternalSecret 산출물(`spec.target.name`, 없으면 `metadata.name`. 종류는 `spec.target.manifest`, 없으면 Secret. `creationPolicy` `Merge`·`None`은 만들지 않으므로 세지 않는다)과 종류·이름까지 정확히 같아야 하고, `optional`이어도 같다.
검사의 종류 표나 참조 키 허용 목록 밖의 것(다른 볼륨 원천, `fileKeyRef` 등)은 실패한다. 참조한 키가 ConfigMap·Secret 안에 있는지(`configMapKeyRef.key` 등),
ExternalSecret이 가져올 Secret 키, 클러스터에서 따로 만든 객체, ServiceAccount 참조는 확인하지 않는다.

같은 검사는 파드 템플릿의 키가 클러스터 쿠버네티스 버전의 스키마 안에 있는지도 확인한다(T223).
허용하는 키는 kubernetes v1.37.4 `api/openapi-spec/v3/api__v1_openapi.json`의 `io.k8s.api.core.v1.PodSpec`(파드 spec)·`io.k8s.api.core.v1.Container`(`containers`·`initContainers` 항목) `properties` 키이고, 대소문자·공백까지 같아야 한다.
checks job은 `scripts/ci/pinned-kubernetes-openapi.ts`의 태그와 sha256으로 고정한 이 파일을 받아(`scripts/ci/fetch-kubernetes-openapi.ts`) sha256이 정확히 같을 때만 쓴다.
`ephemeralContainers`는 없거나 빈 배열이어야 한다. 쿠버네티스 1.37은 비지 않은 `ephemeralContainers`를 Deployment·ReplicaSet·DaemonSet·StatefulSet·Job·CronJob·ReplicationController에서는 템플릿 검증(`ValidatePodTemplateSpec`)으로, Pod에서는 생성 검증(`ValidatePodCreate`)으로 거부한다.
StatefulSet을 수정할 때는 저장된 객체의 spec이 이미 검증에 맞지 않으면 템플릿 검증을 건너뛴다. 그래도 컨트롤러가 그 템플릿으로 만드는 파드는 생성 검증이 거부한다.
terraform job(`scripts/ci/check-kubernetes-version-binding.ts`)은 `kubernetes_version` 변수의 기본값이 `pinned-kubernetes-openapi.ts`의 버전(`1.37`)과 정확히 같은지 확인한다. 클러스터 버전을 바꾸면 `pinned-kubernetes-openapi.ts`의 태그와 sha256도 그 버전의 원문으로 함께 바꾼다(아래 "클러스터 쿠버네티스 버전 올리기" 절).
tfvars로 덮어쓴 버전, 키의 값(타입·허용 값), 기능 게이트로 켜고 끄는 필드의 동작은 확인하지 않는다.

## 클러스터 쿠버네티스 버전 지원 기간 (T225)

Amazon EKS는 쿠버네티스 마이너 버전을 EKS 출시 후 14개월 표준 지원하고, 이어서 12개월 연장 지원한다. 연장 지원 기간에는 클러스터 시간당 추가 요금이 붙고(표준 지원 종료일 UTC 0시부터),
연장 지원 종료일부터는 그 버전으로 새 클러스터를 만들 수 없으며 기존 제어 평면은 알림 없이 가장 오래된 지원 버전으로 자동으로 올라간다.
AWS는 표준 지원 종료일을 최소 60일 전에 알린다. 출처는 EKS 사용자 가이드 "Understand the Kubernetes version lifecycle on EKS"이다.

Security 워크플로의 `EKS version support` job(`scripts/ci/check-eks-version-support.ts`)이 `scripts/ci/pinned-kubernetes-openapi.ts`의 버전(지금 `1.37`, terraform job이 `kubernetes_version` 기본값과 같은지 확인한다)을
그 가이드의 원본 파일 릴리스 달력 표에서 찾아 두 종료일을 읽는다. 원본은 `scripts/ci/pinned-eks-kubernetes-versions.ts`에 커밋 SHA와 sha256으로 고정한
awsdocs/amazon-eks-user-guide `latest/ug/versioning/kubernetes-versions.adoc`이고, job이 받아(`scripts/ci/fetch-eks-kubernetes-versions.ts`) sha256이 정확히 같을 때만 쓴다.

- PR·main 푸시: 오늘(UTC)이 연장 지원 종료일이거나 그 뒤면 실패한다.
- 주간(월요일 00:00 UTC)·수동 실행: 오늘이 표준 지원 종료일 60일 전이거나 그 뒤면 실패한다.
- 다음 경우에는 판정하지 않고 실패한다: `|===` 줄이 짝을 이루지 않거나, 머리 칸 5개(`Kubernetes version`부터 `End of extended support`까지)가 같은 표가
  정확히 하나가 아니거나, 그 표의 속성 줄이 정확히 `[%header,cols="5"]`가 아니거나, 칸이 `|`로 시작하고 다른 `|`가 없는 한 줄이 아니거나,
  칸 수가 5의 배수가 아니거나, 버전 칸이 정확히 역따옴표로 감싼 그 버전(`kubernetes_version` 기본값과 같은 값)인 행이 하나가 아니거나, 그 행의 두 종료일이 "Month D, YYYY" 꼴의 실제 날짜가 아닐 때(월·연도만 있는 근사값 포함).

지금 1.37은 표준 지원이 2027-12-01에, 연장 지원이 2028-12-01에 끝난다. 그래서 PR 검사와 주간 실행이 모두 통과하고, 주간 실행은 2027-10-02(표준 지원 종료 60일 전)부터 실패한다.
고정한 원본은 AWS가 날짜를 바꿔도 따라가지 않는다. 원본의 새 커밋을 고를 때는 그 커밋의 표가 게시된 페이지와 같은지 확인하고 커밋 SHA와 sha256을 함께 바꾼다.
tfvars로 덮어쓴 버전, 노드 그룹 버전, 애드온·차트의 쿠버네티스 호환, 클러스터의 업그레이드 정책(`EXTENDED`가 기본값) 설정은 확인하지 않는다.

## 클러스터 쿠버네티스 버전 올리기 (T226·T230)

`kubernetes_version` 기본값(지금 `1.37`)은 아래 조건을 모두 만족하는 가장 새 마이너로 고른다. 지금 버전을 고른 근거 표와 매니페스트 대조는 [T230](../tasks/T230-kubernetes-1-37-upgrade.md)에, 1.34~1.36의 대조는 [T226](../tasks/T226-kubernetes-1-36-upgrade.md)에 있다.

1. EKS 릴리스 달력(위 절의 고정 원본)에서 표준 지원 중이다.
2. 지금 Argo CD 마이너의 Tested versions 표(argo-cd `docs/operator-manual/tested-kubernetes-versions.md`, 지금 설치한 태그)의 행에 있다.
3. 애드온 차트(AWS Load Balancer Controller·External Secrets Operator·metrics-server)의 프로젝트 문서 호환표와 차트 `kubeVersion`이 허용한다.
   Fluent Bit 차트(`fluent-bit-collector`)는 호환표도 `kubeVersion`도 없으므로 그 버전의 임시 클러스터에서 로그가 모이는지 확인한다(1.37의 결과는 [T239](../tasks/T239-container-logs-to-cloudwatch.md)).
4. helm 공급자(`deploy/terraform/.terraform.lock.hcl`)가 담은 Helm의 지원 범위(Helm 문서 "Version Support Policy") 안이다. 1~3을 만족하는 버전이 범위 밖이고
   그 버전을 범위에 넣는 공급자 릴리스가 없으면, 그 공급자로 그 버전의 임시 클러스터에 다섯 차트를 설치하고 그중 하나 이상을 값을 바꿔 업그레이드해 통과했을 때만 고르고 결과를 태스크 문서에 남긴다.
   임시 클러스터에는 AWS가 없으므로 AWS Load Balancer Controller의 통과 기준은 API 서버가 차트 객체를 받아들이는 것까지다.
   1~3을 먼저 보는 이유는 그 구성요소들은 클러스터 안에서 계속 돌지만 공급자는 apply할 때만 도는 클라이언트이기 때문이다.
   지금 공급자 3.3.0은 Helm 3.20.2를 담아(terraform-provider-helm v3.3.0 `go.mod`) 범위가 1.32~1.35이고 1.37은 범위 밖이라, 실측 결과를 [T230](../tasks/T230-kubernetes-1-37-upgrade.md)에 남겼다.
   클러스터 버전을 범위에 넣는 공급자 릴리스가 나오면 lock을 올린다. 이 조건은 CI가 아니라 사람이 확인한다.

버전을 바꾸는 PR은 다음 셋을 함께 바꾼다.

- `variables.tf` 기본값
- `scripts/ci/pinned-kubernetes-openapi.ts`: 버전·그 마이너의 프리릴리스 아닌 최신 태그·그 태그의 `api__v1_openapi.json` sha256
- `deploy/local/kind.yaml`의 노드 이미지: kind 릴리스 노트에 있는 그 마이너 이미지의 태그와 다이제스트를 함께. 태그의 마이너가 다르면 로컬 클러스터 테스트가 실패한다("로컬 분산 환경" 절)

CI 테스트의 버전 문자열은 이 고정 파일에서 읽으므로 따로 고치지 않는다. 이 문서의 "지금" 값은 함께 고친다.
사이 마이너(지금 버전 다음부터 목표까지)마다 EKS 사용자 가이드 "Review release notes for Kubernetes versions on standard support"(awsdocs `latest/ug/versioning/kubernetes-versions-standard.adoc`)의
중요 변경과 쿠버네티스 "Deprecated API Migration Guide"의 제거 API를 읽고 매니페스트·노드 설정을 대조한다.

새 클러스터는 기본값 그대로 한 번의 `terraform apply`로 만든다. 이미 만든 클러스터는 한 번에 한 마이너씩만 올릴 수 있다
("you can update only one minor version at a time", EKS 사용자 가이드 "Update existing cluster to new Kubernetes version" — awsdocs `latest/ug/clusters/update-cluster.adoc` 98행).
그래서 지금 클러스터 버전부터 목표까지 사이 마이너를 하나씩 지정해 apply한다. 1.33으로 만든 클러스터는 다음 순서이고, 그보다 새 버전이면 그 버전 다음 줄부터 한다.

```bash
terraform apply -var kubernetes_version=1.34
terraform apply -var kubernetes_version=1.35
terraform apply -var kubernetes_version=1.36
terraform apply   # 기본값 1.37
```

- 각 apply는 제어 평면을 먼저 올리고, 관리형 애드온(coredns·kube-proxy·eks-pod-identity-agent·vpc-cni)과 관리형 노드 그룹이 그 버전을 따라온다.
  terraform-aws-eks v21.30.2는 애드온의 `most_recent` 기본값이 true이고(`variables.tf` `addons`), `data "aws_eks_addon_version"`이 `kubernetes_version`에 맞는 버전을 골라 두 `aws_eks_addon` 리소스에 준다(`main.tf` 819~827·838·891행).
  관리형 노드 그룹은 버전을 따로 주지 않으면 클러스터 버전과 그 버전의 최신 AL2023 AMI를 쓴다(`node_groups.tf` 288행, `modules/eks-managed-node-group/variables.tf` `ami_type`·`use_latest_ami_release_version` 기본값).
- 각 단계 전에 EKS upgrade insights에서 그 버전으로 올리는 데 걸리는 문제가 없는지 본다(같은 가이드 57·94행).
- 각 단계 뒤 다음으로 가기 전에 클러스터 버전과 노드 그룹 버전이 그 단계 값인지, 관리형 애드온이 모두 `ACTIVE`인지, Argo CD 애플리케이션이 `Synced`·`Healthy`인지 확인한다.
- 제어 평면은 올린 뒤 7일 안에 이전 버전으로 되돌릴 수 있다(같은 가이드 23행).

CI는 고정 버전의 EKS 지원 기간(앞 절), 기본값이 고정 스키마의 버전과 같은지(T223 바인딩), `kind.yaml` 노드 이미지 태그의 마이너가 그 버전과 같은지("로컬 분산 환경" 절), 그 버전이 설치하는 Argo CD 태그의 Tested versions에 있는지(조건 2, "Argo CD 릴리스 원문과 버전 맞춤" 절)만 확인한다.
조건 3의 호환, 조건 4의 Helm 지원 범위, 조건을 만족하는 더 새 마이너가 있는지, tfvars·`-var`로 준 버전, 이미 만든 클러스터의 실제 버전과 한 단계씩 올렸는지는 확인하지 않는다.

## BFF Pod 종료 시간 (T209)

BFF는 SIGTERM을 받으면 `/ready` 503 → drain(`BFF_SHUTDOWN_DRAIN_DELAY_MS`, production 기본 5초) → SSE를 나눠 닫으며
(`BFF_SHUTDOWN_SSE_SPREAD_MS`, production 기본 15초, T347) 처리 중 요청과 함께 대기(`BFF_SHUTDOWN_TIMEOUT_MS`, 기본 20초) → 정리 순서로 끝난다(T056). 쿠버네티스는 `terminationGracePeriodSeconds`
(`deploy/k8s/base/bff.yaml`, 지금 40초, 없으면 30초)가 지나면 남은 프로세스에 SIGKILL을 보낸다.

SSE를 한꺼번에 닫으면 그 클라이언트가 모두 1~5초 안에 남은 Pod로 다시 붙어 다른 사용자의 요청까지 밀린다. 그래서 100ms마다 조금씩 닫는다.
한 번에 하나는 닫으므로 production 기본값에서 열린 SSE가 150개보다 적으면 15초보다 일찍 끝난다. 아직 닫지 않은 SSE에는 변경 신호가 계속 간다.
나누는 시간은 `BFF_SHUTDOWN_TIMEOUT_MS` 안에 들어 있어 아래 예산을 늘리지 않는다. 그보다 길게 주면 BFF가 기동하지 않고, `BFF_SHUTDOWN_TIMEOUT_MS`를
15초보다 짧게 주면 나누는 시간의 기본값도 그만큼 짧아진다. 0이면 한꺼번에 닫는다. drain과 나누는 시간의 합(지금 20초)은 ALB가 내려가는 Pod를
기다리는 시간(`deregistration_delay`, 지금 30초)보다 짧게 둔다. Pod가 SIGKILL로 갑자기 죽으면 나누지 못한다.

CI(`scripts/ci/check-bff-shutdown-budget.ts`)는 production overlay를 렌더한 결과에서 drain + 요청 대기가 grace보다 작은지 확인한다.
probe 실패로 재시작할 때도 같은 예산을 따른다. 컨테이너 `livenessProbe`·`startupProbe`에 `terminationGracePeriodSeconds`를 두면 그 값도 같은 관계로 검사한다.
앱 값은 렌더된 ConfigMap(envFrom)과 컨테이너 env를 `loadRuntimeConfig`에 그대로 넣어 얻는다.
`NODE_ENV`는 이미지 `ENV`에도 있지만 렌더 결과로 확정할 수 없으므로 매니페스트에 있어야 한다(없으면 실패). 남는 시간(지금 15초)은 정리 단계 몫이고,
앱은 이 단계에 상한을 두지 않는다. `bff-secrets`(Secret)의 값은 저장소에 없어 보지 않으므로 Secrets Manager에 종료 키를 넣지 않는다.
렌더는 Argo CD가 쓰는 kustomize 버전(지금 5.8.3, Argo CD v3.6.7)으로 한다. Argo CD 이미지 태그(`global.image.tag`)를 바꾸면 그 태그의 argo-cd
`hack/tool-versions.sh` `KUSTOMIZE_VERSION`으로 CI 버전과 sha256을 맞춘다("Argo CD 버전" 절). 버전이 다르면 checks job이 렌더 앞에서 실패한다("Argo CD 릴리스 원문과 버전 맞춤" 절).

## BFF의 메모리와 SSE 상한 (T399)

Pod 하나가 함께 여는 SSE는 `BFF_SSE_MAX_CONNECTIONS`(기본 10,000)까지다. 이 값은 `deploy/k8s/base/bff.yaml`의 메모리 요청량(768Mi), 한도(1Gi)와 함께 정했다. 이 셋이나 `BFF_PASSWORD_HASH_CONCURRENCY`를 바꾸면 아래 합을 다시 계산한다.

| 쓰는 곳 | 크기 |
| --- | --- |
| 켜진 직후 | 약 35MB |
| 함께 도는 비밀번호 해시 | 64MB × `BFF_PASSWORD_HASH_CONCURRENCY`(4) = 256MB |
| SSE 10,000개 | 약 220~240MB |
| 자리를 못 얻은 화면의 확인과 그 밖의 요청 | 약 190MB |
| 합 | 약 710MB. 요청량 768Mi 안이고 한도의 약 70% |

CI 러너에서 한도를 1Gi로 건 컨테이너로 두 번 쟀고 최고 711MB와 717MB였다. 실제 EKS에서는 재지 않았다. 변경 신호가 많은 연결에 한꺼번에 나갈 때와 받는 쪽이 느릴 때도 재지 않았고, 남는 약 300MB가 그 몫이다.

- **자리가 다 차면** BFF는 200으로 `change` 신호 한 번과 `retry` 30~55초를 보내고 닫는다. 화면은 신호를 받아 바뀐 것을 가져오고, 그 시간 뒤에 다시 붙는다.
  자리를 못 얻은 화면도 그대로 쓸 수 있고, 다른 기기의 변경만 최대 55초쯤 늦게 보인다. 스스로 저장한 것은 바로 보인다.
  55초는 웹이 소식 없는 연결을 버리는 62.5초(T379)보다 짧아야 한다.
- **로그**: Pod마다 1분에 한 줄 `sse_capacity_reached`(warn, `maxConnections`, `suppressed`)를 남긴다.
- **Pod가 늘어나는가**: HPA는 CPU만 본다. 조용히 열린 SSE는 CPU를 거의 쓰지 않아 10,000개로도 늘지 않는다. 자리를 못 얻은 화면이 Pod마다 천 개를 넘으면 그 확인이 CPU를 써서 늘기 시작한다(CI 러너에서 잰 CPU로 계산했다).
  그보다 적으면 늦게 보이는 채로 남는다. 이 로그가 이어지면 `minReplicas`를 올린다.
- **배포 중**: 닫힌 연결이 남은 Pod에 고르게 다시 붙는다. 먼저 있던 Pod가 차 있으면 못 얻은 화면이 30~55초마다 다시 와서 새 Pod의 자리를 얻는다.
  Pod마다 상한의 절반이 열려 있으면 Pod 4개까지는 모두 5초 안에 얻는다. 80%면 가장 늦은 화면이 Pod 2개에서 1분, 4개에서 9분, 10개에서 10분이다. 모의 계산이고 실제 배포에서 재지 않았다.
- **요청량**: 768Mi다. 노드의 메모리가 모자라면 kubelet은 [요청량을 넘게 쓰는 Pod부터 내보내므로](https://kubernetes.io/docs/concepts/scheduling-eviction/node-pressure-eviction/#pod-selection-for-kubelet-eviction) 잰 최고 사용량보다 크게 둔다.
  t3.large 하나에 놓을 수 있는 메모리는 약 7,008MiB다([AWS의 계산식](https://docs.aws.amazon.com/batch/latest/userguide/memory-cpu-batch-eks.html)에 [Pod 35개](https://github.com/aws/amazon-vpc-cni-k8s/blob/master/misc/eni-max-pods.txt)를 넣은 값). HPA의 최대와 배포 중의 하나를 더해 BFF 11개(8,448MiB)와 웹 11개(2,816MiB)면
  11,264MiB로, 기본 노드 두 대(14,016MiB)에 들어간다. 애드온의 요청량은 더하지 않았다. 노드를 스스로 늘리는 것은 없으므로 더 큰 `maxReplicas`에는 노드 수도 함께 올린다.

## 필수 운영 설정 (production overlay)

| 값 | 이유 |
| --- | --- |
| `NODE_ENV=production` | BFF는 정확히 `production`·`development`·`test` 중 하나만 받는다(미설정은 `development`). 그 밖의 값(빈 값, 앞뒤 공백·줄바꿈, 대소문자 다름)이면 서버·마이그레이션 Job·세션 폐기 도구가 `process_fatal_error` 한 줄을 남기고 기동하지 않는다(T202). Bun.serve의 개발 오류 페이지 기본값도 정확히 `production`일 때만 꺼지므로 값을 고쳐 읽지 않는다 |
| `BFF_LOG_FORMAT=json` | BFF는 정확히 `json`·`pretty`만 받는다(미설정은 `NODE_ENV=production`이면 `json`, 그 밖은 `pretty`). 그 밖의 값(빈 값, 앞뒤 공백·줄바꿈, 대소문자 다름)이면 서버·마이그레이션 Job·세션 폐기 도구가 JSON `process_fatal_error` 한 줄을 남기고 기동하지 않는다(T205). 보안 이벤트 조사([incident-response.md](../security/incident-response.md))는 JSON 로그를 전제로 한다 |
| `BFF_TRUSTED_PROXY_HOPS=1` | ALB가 X-Forwarded-For 끝에 클라이언트 IP를 붙인다. SSR 요청도 웹이 그 헤더를 넘긴다(T058) |
| `BFF_REQUIRE_TLS_BACKENDS=true` | RDS `sslmode=verify-full`, Redis `rediss://`가 아니면 기동하지 않는다. RDS CA는 BFF 이미지에 들어 있다 |
| `BFF_EXPECTED_REPLICAS` | HPA 최소값. Redis 장애 때 레이트 리밋 대체 한도를 나눈다(T065) |
| `BFF_PUBLIC_URL`·`BFF_INTERNAL_URL` | 웹이 실행 시 읽는 BFF 주소(T058). `BFF_INTERNAL_URL`은 웹과 API의 호스트가 같을 때 SSR이 부른다. 운영처럼 다르면 SSR은 BFF를 부르지 않는다(T394) |
| ALB `idle_timeout=60` | SSE ping 25초, BFF keep-alive 75초 사이(T056). 웹도 이 ping이 62.5초 동안 없으면 새로 붙는다(T379). ping 간격을 60초쯤으로 늘리거나 이름을 바꾸면, 새 웹을 배포해도 전에 열어 둔 탭은 멀쩡한 연결을 되풀이해 다시 연다 |
| ALB `routing.http.desync_mitigation_mode=strictest` | RFC 7230을 지키지 않는 요청(AWS 분류 Acceptable·Ambiguous·Severe)은 ALB가 막고 Pod에 넘기지 않는다. 기본 `defensive`는 Acceptable·Ambiguous를 Pod까지 넘긴다(T196) |
| ALB `routing.http.drop_invalid_header_fields.enabled=true` | 유효하지 않은 헤더 필드는 ALB가 지운 뒤 요청을 넘긴다. 기본 `false`는 그대로 넘긴다 |
| ALB `access_logs.s3.enabled=true`, `access_logs.s3.bucket=<ALB_ACCESS_LOG_BUCKET>` | 액세스 로그는 기본 꺼짐이다. 막힌 요청의 분류 이유(`classification_reason`)는 액세스 로그에만 남는다(T199). 버킷은 Terraform `alb-access-logs.tf`가 만든다 |
| 웹 대상 그룹 `stickiness.enabled=true`, `lb_cookie`, 60초 | 문서와 그 문서가 가리키는 파일을 되도록 같은 Pod에서 받게 한다(T359, 아래 "롤링 배포 중의 웹 파일") |
| 네임스페이스 `pod-readiness-gate-inject` | 새 Pod가 ALB에서 healthy가 된 뒤 롤링을 진행한다 |

BFF의 숫자 설정은 모두 정수다. 서버와 세션 폐기 도구는 자기가 읽는 숫자 설정이 정수가 아니거나 최솟값보다 작으면 설정 이름과 최솟값을 알리고 기동하지 않는다.
설정마다 상한도 있다. 넘으면 이름, 상한, 까닭을 알리고 기동하지 않는다(T323). 상한은 값이 닿는 곳(타이머, PostgreSQL, 쿠키, 포트, Bun)이 받는 가장 큰 값이고,
그런 곳이 없으면 정확히 셀 수 있는 가장 큰 정수(2^53-1)다. 세션 cutoff 캐시의 30초는 보안 규칙이고, `BFF_SHUTDOWN_SSE_SPREAD_MS`의 상한은 `BFF_SHUTDOWN_TIMEOUT_MS`의 값이다(T347).
오류에 받은 값은 싣지 않는다. 마이그레이션 Job은 숫자 설정을 읽지 않아 그대로 끝나고, 그 뒤 새 Pod가 뜨지 않는다(T275).

ALB 세 속성(`desync_mitigation_mode=strictest`, `drop_invalid_header_fields.enabled=true`, `access_logs.s3.enabled=true`)은
CI(`scripts/ci/check-alb-request-validation.ts`)가 렌더한 production overlay(`kustomize build`)의 모든 Ingress에서
`load-balancer-attributes` 값을 읽어 정확한 값으로 확인한다. 오버레이 패치로 주석을 덮어도 적용되는 값을 본다(T211).
항목은 컨트롤러와 같은 규칙(`\` 이스케이프, 쉼표 뒤에 `=`가 있을 때만 나눔)으로 나눈다.
렌더 결과에 Ingress가 없거나 IngressClass·IngressClassParams가 있으면 실패한다 — IngressClassParams의 속성은 주석보다 우선한다.
`access_logs.s3.bucket`은 값이 비어 있지 않은지만 확인한다 — 액세스 로그를 켜면 이 속성이 필수다(ELB API `LoadBalancerAttribute`).
컨트롤러는 이 주석에 적힌 속성만 바꾸므로, 주석에서 지워도 ALB 값은 그대로 남는다 — 되돌리려면 값을 적어서 바꾼다.

이 렌더가 Argo CD가 적용하는 결과와 같다는 전제 중 저장소 안 Application 쪽은 렌더 앞에서 CI(`scripts/ci/check-argocd-render-source.ts`)가 확인한다(T212):
`deploy/argocd/production.yaml`의 `spec`에 `sources`·`sourceHydrator`가 없고, `spec.source`는 `repoURL`·`targetRevision`·`path`만 가지며
`path`가 CI 렌더 경로와 정확히 같고, 그 경로에 `.argocd-source`로 시작하는 파일이 없다.
`argocd-cm`의 kustomize 설정(`kustomize.buildOptions`·`kustomize.path.<버전>`·`kustomize.enable`)·설정 관리 플러그인, 클러스터에 실제로 깔린 Argo CD가 쓰는 kustomize 버전(CI는 `argocd-values.yaml` 태그의 원문과만 맞춰 본다, T231), 클러스터에서 바꾼 Application 값,
`repoURL`·`targetRevision`이 이 저장소·`main`인지, Application 파일 안 같은 키 중복은 확인하지 않는다.
Argo CD가 이 렌더 값을 그대로 적용하고 클러스터에서 바뀐 값·Git에서 지운 리소스를 되돌린다는 전제 중 같은 Application의 동기화 설정은 CI(`scripts/ci/check-argocd-sync-policy.ts`)가 허용 목록으로 확인한다(T214):
Application 주석(`metadata.annotations`)은 허용하지 않는다(`argocd.argoproj.io/skip-reconcile`은 이 Application 처리를 멈추고, `argocd.argoproj.io/manifest-generate-paths`는 그 경로 밖 파일만 바뀐 커밋을 다시 렌더하지 않는다).
`spec.syncPolicy`는 `automated`·`syncOptions`·`retry`만 가지고, `automated`는 `prune`·`selfHeal`만 불리언 `true`로 가지며,
`syncOptions` 원소는 `CreateNamespace=true`·`ServerSideApply=true` 중 하나와 정확히 같은 문자열이고(Argo CD도 정확한 문자열로 비교한다),
`spec.ignoreDifferences`가 무시하는 필드는 HPA가 바꾸는 `apps`/`Deployment` `/spec/replicas`뿐이다. `RespectIgnoreDifferences=true`처럼 목록 밖 값은 위험도와 무관하게 실패한다.
`retry` 값은 재시도 횟수·간격·새 리비전으로 다시 시도할지만 정하므로 확인하지 않는다.
Argo CD 3.6부터 `ServerSideApply=true`인 Application은 Server-Side Diff로 비교한다: 이미 있는 리소스에 dry-run apply를 보내 그 결과를 클러스터의 값과 비교한다(argo-cd v3.6.7 `controller/state.go` 1210~1217행, `gitops-engine/pkg/diff/diff.go` 147~163행).
비교 결과는 캐시한다. 새 리비전, Application 설정 변경, 새로고침 요청, `Unknown` 상태, 캐시 없음 중 하나면 모든 리소스에 dry-run을 보내고, 그 밖에는 `resourceVersion`이 바뀐 리소스에만 보낸다(같은 태그 `controller/state.go` 1275~1326행, `util/argo/diff/diff.go` 340~389행).
dry-run에는 검증 웹훅이 돈다. 웹훅이 거부하거나 `failurePolicy: Fail`인 웹훅이 응답하지 않아 dry-run이 하나라도 실패하면 Application에 `ComparisonError`가 붙고 동기화 상태가 `Unknown`이 된다. `Unknown`인 동안 자동 동기화와 selfHeal이 돌지 않는다
(같은 태그 `controller/state.go` 1004~1009·1119~1120행, `controller/appcontroller.go` 2689~2691행). `Unknown`이면 비교마다 모든 리소스를 다시 확인하므로, 웹훅이 살아나면 다음 비교에서 풀린다.
지금 렌더에서 해당하는 것은 `ExternalSecret`(External Secrets 웹훅)과 `Ingress`(ALB 컨트롤러 웹훅)이고 둘 다 `Fail`이다. 웹훅이 멈춰도 그 리소스에 dry-run을 보낼 때까지는 `Synced`로 남는다.
`Ingress`는 바뀌지 않으면 다음 배포 커밋에서 처음 드러날 수 있다. `ExternalSecret`은 웹훅만 멈추고 External Secrets 컨트롤러는 살아 있으면, 컨트롤러가 `refreshInterval`(운영 1시간)마다 상태를 고쳐 `resourceVersion`이 바뀌므로 새 커밋 없이도 약 1시간 안에 드러날 수 있다. 둘 다 멈추면 `Ingress`와 같다([T228](../tasks/T228-argocd-3-6-upgrade.md)).
`argocd-cm`의 `resource.customizations.ignoreDifferences.<group_kind>`·`resource.customizations.ignoreDifferences.all`·`resource.compareoptions`,
`resource.exclusions`·`resource.inclusions`(제외 목록에 있거나 포함 목록에 없는 리소스 종류는 Argo CD가 모르는 리소스가 되어 동기화되지 않는다),
AppProject `spec.syncWindows`·리소스 목록(`clusterResourceWhitelist`·`clusterResourceBlacklist`·`namespaceResourceWhitelist`·`namespaceResourceBlacklist`, 허용되지 않은 리소스 종류는 동기화되지 않는다),
Application `metadata.namespace`(컨트롤러가 처리하는 네임스페이스는 Terraform `helm_release.argocd`의 `namespace`(지금 `argocd`)와 `argocd-cmd-params-cm`의 `application.namespaces`(또는 컨트롤러·서버의 `--application-namespaces` 인자)가 정한다), 수동 동기화 옵션(`argocd app sync --sync-option`·UI), `kubectl` 등으로 클러스터에서 바꾼 Application, `deploy/argocd/local.yaml`은 확인하지 않는다.
렌더한 리소스가 Argo CD에서 일반 리소스로 적용·비교·정리된다는 전제는 CI(`scripts/ci/check-argocd-resource-annotations.ts`)가 렌더 결과의 주석 허용 목록으로 확인한다(T216):
키 접두가 `argocd.argoproj.io`·`helm.sh`이거나 그 서브도메인(`link.argocd.argoproj.io` 등, 대소문자 무시)인 주석은 기본 거부이고,
허용하는 것은 모든 리소스의 `argocd.argoproj.io/sync-wave`(`+`·앞자리 0·`-0` 없는 9자리 이하 10진 정수 — Argo CD는 정수로 읽지 못한 웨이브를 오류 없이 `helm.sh/hook-weight` 값이나 0으로 바꾼다),
`batch/v1` `Job`의 `argocd.argoproj.io/hook: Sync`·`argocd.argoproj.io/hook-delete-policy: BeforeHookCreation`뿐이다.
`argocd.argoproj.io/sync-options`(`Prune=false`·`Delete=false`면 Git에서 지운 리소스가 남는다)·`compare-options`·`helm.sh/resource-policy` 등은 값과 무관하게 실패한다.
클러스터에서 붙인 주석(`Prune=false`는 클러스터의 객체 주석을 읽는다), 레이블, `deploy/k8s/overlays/local`은 확인하지 않는다(웨이브 사이 순서는 위 동기화 순서 절, T218).

DB 연결 수는 [database.md](database.md)의 예산 식과 연결 한도로 확인한다. Pod 수, 풀 크기, 계정의 한도, RDS 인스턴스 가운데 하나를 바꿔 식이 깨지면 CI가 실패한다(T265). CI가 보지 않는 것은 그 문서의 "연결 한도"에 있다.

### 네이티브 앱의 최소 버전

`pub.appConfig`가 플랫폼마다 답하는 최소 버전이다(T418). 선택 설정이라 production overlay에는 없다.

| 값 | 뜻 |
| --- | --- |
| `BFF_MIN_APP_VERSION_IOS` | 이보다 낮은 iOS 앱을 막는다 |
| `BFF_MIN_APP_VERSION_ANDROID` | 이보다 낮은 Android 앱을 막는다 |

- 비어 있으면 `0.0.0`이고 아무도 막지 않는다.
- 점으로 나눈 정수 셋(`2.10.0`)만 받고 정수마다 다섯 자리까지다. 아니면 서버와 세션 폐기 도구가 이름만 알리고 기동하지 않는다.
- 올려도 캐시에 남은 옛 답만큼 늦는다. 수치는 `apps/bff/src/trpc/cache.ts`의 `CACHE_DIRECTIVES_BY_PATH`에서 온다. 롤링 배포 중에는 옛 Pod도 옛 값을 답한다.
  - 공유 캐시가 없으면(지금) 앱이 받아 둔 답이 `max-age`인 5분까지 남는다.
  - BFF 앞에 공유 캐시를 두면 통틀어 최악은 약 70분이다(`s-maxage` 10분 + `stale-while-revalidate` 60분). 앱은 공유 캐시가 붙인 `Age`까지 나이로 세므로([RFC 9111 4.2.3](https://www.rfc-editor.org/rfc/rfc9111#section-4.2.3)) 여기에 5분을 더하지 않는다.
- 앱은 글자가 아니라 자리마다 숫자로 견준다. `10.0.0`이 `9.0.0`보다 크다.

### 앱의 WebView 표 (T429, T430)

| 값 | 뜻 |
| --- | --- |
| `BFF_WEB_TICKETS_ENABLED` | `true`면 앱 세션이 `auth.issueWebTicket`으로 WebView용 표를 받고, WebView가 `GET /auth/web-session`으로 그 표를 웹 세션으로 바꾼다(T430). 기본 `false`(둘 다 404) |
| `BFF_RATE_LIMIT_WEB_SESSION_IP`, `…_WINDOW_MS` | `GET /auth/web-session`의 IP 한도. 기본 30회/60초. Redis 장애 때는 인스턴스 메모리로 센다 |

- 켜기 전에 T416(앱 세션에 딸린 웹 세션, `f79db615`)을 담은 이미지가 모든 Pod에 나가 있어야 한다. 옛 Pod가 딸린 세션을 회전하면 관계를 지운다.
- 켠 뒤에는 T416 이전 이미지로 되돌리지 않는다. 되돌려야 하면 먼저 끈다.

### ALB 액세스 로그

- **적용 순서**: `terraform apply`로 버킷·정책을 만든 뒤 Argo CD가 ingress를 동기화하게 한다. ELB는 로그를 켤 때 버킷에
  `ELBAccessLogTestFile`을 써서 권한을 확인하고, 정책이 쓰기를 허용하지 않거나 암호화가 SSE-S3가 아니면 거부한다. 속성 변경은
  하나라도 바꿀 수 없으면 호출 전체가 실패한다(`ModifyLoadBalancerAttributes`). 컨트롤러는 속성 적용이 실패하면 그 조정을 멈추므로,
  이 주석의 다른 속성뿐 아니라 리스너·리스너 규칙·TargetGroupBinding 변경도 반영되지 않는다. 첫 생성이면 리스너 없는 ALB가 남아
  트래픽을 받지 못한다(T199 문서에 컨트롤러 소스 근거).
- **버킷을 지울 때**: 먼저 로그를 끈다 — 지운 뒤 다른 계정이 같은 이름으로 버킷을 만들면 ELB가 로그를 그 버킷에 쓸 수 있다(AWS
  "Enable access logs"). 주석에서 키를 지워도 ALB 값은 남으므로 `access_logs.s3.enabled=false`를 적어 동기화한 뒤 지우고, CI 검사의
  필수 쌍도 같은 변경에서 바꾼다. 그다음 버킷 정책에서 삭제·덮어쓰기 거부 두 문장(`DenyObjectDeletion`,
  `DenyWritesFromNonServicePrincipals`)을 지우는 `terraform apply`를 하고, 그 뒤에 버킷을 비우고 지운다. 거부가 남아 있으면
  비우기가 거부되므로 이 순서가 바뀌면 멈춘다.
- **버킷**: 로그 전용, 퍼블릭 접근 차단, SSE-S3(ELB가 지원하는 유일한 서버 측 암호화), TLS 아닌 요청 거부, 같은 리전. 쓰기는 ELB 로그 전송
  서비스 주체에게 `AWSLogs/<계정>/` 아래 `PutObject`만 허용하고, 읽기는 계정의 IAM 권한으로만 한다. 위치는
  `AWSLogs/<계정>/elasticloadbalancing/<리전>/연/월/일/`, 노드마다 5분에 한 파일이다.
  버킷 정책과 수명 규칙이 그대로인 동안에는 보관 기간 안에 계정의 어떤 IAM 주체도 객체를 지우거나 덮어쓰지 못한다(버킷 정책 거부:
  모든 주체의 객체 삭제, AWS 서비스 주체가 아닌 요청의 쓰기). S3 수명 규칙의 만료는 거부와 상관없이 돈다 — AWS "Troubleshooting Amazon S3 Lifecycle issues": 수명 규칙의
  만료는 `DeleteObject`를 쓰지 않아 버킷 정책의 `Deny`가 막지 못한다(T207).
- **보관**: S3가 92일(`alb_access_log_retention_days`, 92 이상 정수만 허용) 뒤 지운다. 연속한 3개월의 최장 길이가 92일이라,
  웹 접속 기록 보관의 국내 기준(통신비밀보호법 제2조제11호 마목의 자료(인터넷 로그기록자료), 같은 법 시행령
  제41조제2항제2호의 3개월 이상)을 하한으로 따른 값이다. tooday가 그 의무 대상인지는 판단하지 않았다.
  OWASP Logging Cheat Sheet에 따라 정한 기간보다 오래 두지 않는다.
- **담기는 것**: 요청마다 클라이언트 IP·포트, 요청 줄, User-Agent, 응답 코드, 분류(`classification`, `classification_reason`)가
  남는다. AWS 문서는 요청 줄에 클라이언트가 보낸 URL을 그대로 남긴다고 적으므로, GET URL에 실리는 tRPC query 입력(id·날짜 범위·커서)도
  담긴다고 보고 다룬다. 필드 목록에 쿠키·요청 본문 필드는 없다.
  요청이 어느 계정의 화면에서 왔는지 밝히면(`?account=`, T296) 그 사용자 id의 끝 8자리도 담긴다. 이것만으로는 누구인지 알 수 없지만,
  DB나 컨테이너 로그의 `userId`와 이을 수 있으므로 익명 값으로 다루지 않는다.
  SSE에는 웹의 구독마다 새로 만든 무작위 연결 id(`&connection=`, T382)도 담긴다. BFF는 이 값을 Redis의 연결 자리에만 두고 DB와 컨테이너 로그에는 남기지 않는다.
- **한계**: ELB는 로그를 best-effort로 남긴다 — 모든 요청의 완전한 기록이 아니다. 막힌 요청 수 자체는 지표
  `DesyncMitigationMode_NonCompliant_Request_Count`로 본다. 버킷 정책이나 수명 규칙을 바꿀 권한이 있는 주체(Terraform 실행 주체,
  관리자, 루트)는 거부 문장을 지우거나 만료 일수를 줄여 로그를 일찍 지울 수 있다(거부는 수명 규칙 만료를 막지 않는다). 그 변경은
  CloudTrail 관리 이벤트로 남고, CloudTrail 기본 이력은 90일이다(T207).
- **CI 고정**: 버킷 정책 네 문장(전체), 수명 규칙(버킷 전체 92일 만료, 다른 동작 없음), 보관 일수 검증(91·92.5 거부)을
  `deploy/terraform/tests/alb_access_logs.tftest.hcl`이 `terraform test`로 고정한다. 실제 aws provider를 가짜 키로 쓰고 target·override로
  AWS를 부르지 않는다. provider가 만든 JSON을 비교할 뿐, AWS가 정책을 어떻게 평가하는지는 보지 않는다(T208).

### 롤링 배포 중의 웹 파일 (T359)

웹의 스크립트와 스타일은 이름에 내용의 해시가 들어가고, Pod는 자기 빌드의 파일만 가진다. 롤링 배포 중에는 옛 Pod와 새 Pod가 함께 요청을 받으므로,
문서를 준 Pod가 아닌 Pod에 파일을 물으면 404가 날 수 있다. 진입 스크립트가 404면 화면이 보여도 입력을 받지 않는다.
이것을 줄이려고 웹의 대상 그룹에만 ALB의 [고정 세션](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/sticky-sessions.html)을 켠다.

- 쿠키가 없는 첫 요청은 아무 Pod로나 가고, ALB가 그 답에 쿠키 `AWSALB`와 `AWSALBCORS`를 싣는다. 이어지는 파일 요청은 그 쿠키로 같은 Pod에 간다. 앱은 이 쿠키를 읽지 않는다.
- 60초는 마지막 요청부터 센다. 문서와 파일을 받는 동안만 붙어 있으면 되고, 길면 HPA가 늘린 Pod로 옮겨 가는 것이 늦다.
- BFF에는 켜지 않는다. 어느 Pod에 물어도 답이 같다.

**막지 못하는 때**

- 문서를 준 Pod가 파일을 다 주기 전에 대상에서 빠지면 ALB는 다른 Pod로 보낸다. 옛 Pod가 하나 빠질 때마다 그 직전에 문서를 받은 사람이 해당한다. 화면을 새로 열어야 한다.
- 쿠키를 막은 브라우저, 그리고 마지막 요청에서 60초가 지난 탭은 전처럼 아무 Pod로나 간다. 로그인한 화면의 코드를 못 받으면 앱이 문서를 한 번 새로 연다
  ([web-cache-policy.md](../conventions/web-cache-policy.md)의 "로그인한 화면의 코드").

**대가**: 한 Pod의 SSR만 고장 나면 새로 고쳐도 60초 안에는 같은 Pod로 가고, 그때마다 60초를 다시 센다. 웹의 헬스체크는 정적 파일 `/robots.txt`라 그 Pod가 대상에 남기 때문이다.
전에는 새로 고치면 다른 Pod로 갈 수 있었다.

**첫 배포 뒤 확인**: 실제 ALB에서는 아직 재지 않았다.

- `curl -sI https://<WEB_HOST>/login`의 답에 `AWSALB` 쿠키가 있고, `curl -sI https://<API_HOST>/health`의 답에는 없는지 본다.
- 쿠키를 실은 요청이 한 Pod로만 가는지 본다. 웹 Pod가 둘 이상일 때 한 곳에서 쿠키를 이어 보낸다.

  ```sh
  for i in $(seq 20); do curl -s -o /dev/null -A sticky-check -c /tmp/alb-cookies -b /tmp/alb-cookies https://<WEB_HOST>/login; done
  ```

  액세스 로그에는 쿠키가 남지 않으므로 User-Agent가 `sticky-check`인 줄을 찾아 `target:port`가 하나인지 본다("ALB 액세스 로그" 절). `-c`와 `-b`를 빼고
  User-Agent를 바꿔 한 번 더 보내면 여럿이 나와야 한다. 여기서도 하나면 이 확인으로는 알 수 없다.

**가용 영역**: AWS는 고정 세션의 [요구 사항](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/edit-target-group-attributes.html)으로 가용 영역마다 정상 대상 하나를 든다. 우리는 영역이 셋이고 노드와 웹 Pod가
기본으로 최소 둘씩이라, 웹이 없는 영역이 있을 수 있다. 그래도 동작할 것으로 본다. 같은 문서가 고정 세션을 켜지 못한다고 적은 것은 교차 영역 분산을 껐을 때뿐이고,
켜져 있으면 웹이 없는 영역의 ALB 노드도 다른 영역의 Pod로 보낸다. ALB의 교차 영역 분산은 늘 켜져 있고 대상 그룹에서만 끌 수 있는데, 우리는 끄지 않는다.
**대상 그룹에 `load_balancing.cross_zone.enabled=false`를 적지 않는다.** 이것은 문서에서 이끌어 낸 판단이라, 첫 배포 뒤 위의 방법으로 확인한다.

**끄기**: 주석을 지우거나 이 변경을 되돌리는 것으로는 꺼지지 않는다. 컨트롤러는 적힌 속성만 바꾸고 나머지는 대상 그룹에 있던 값으로 둔다.
`web` Service의 주석을 `deregistration_delay.timeout_seconds=30,stickiness.enabled=false`로 바꿔 배포하고, 켜져 있기를 요구하는 CI 검사도 같은 PR에서 고친다.
켜고 끄는 것은 돌고 있는 대상 그룹의 속성만 바꾼다. 대상 그룹을 새로 만들지 않는다(컨트롤러 3.8.0 소스로 확인).

CI(`scripts/ci/check-web-stickiness.ts`)는 렌더한 production overlay에서 Ingress가 가리키는 서비스마다 실제로 걸릴 값을 본다. 컨트롤러는 Service의 주석이 있으면
Ingress의 같은 주석을 합치지 않고 통째로 대신하므로, 검사도 그렇게 고른 값을 읽는다. 아래 중 하나라도 어긋나면 실패한다.

- `web`은 켜져 있고 `lb_cookie`, 60초이며 `target-type`이 `ip`다. 다른 서비스는 꺼져 있다.
- Ingress의 `target-group-attributes`에 적은 속성(지금은 `deregistration_delay`)이 모든 서비스에 같은 값으로 걸린다. Ingress에 속성을 더하면 `web`의 주석에도 더한다.

## Pod가 나갈 수 있는 곳 (T291)

`tooday` 네임스페이스의 Pod는 기본으로 어디로도 나가지 못한다. 일에 필요한 길만 NetworkPolicy로 연다.

| 워크로드 | 갈 수 있는 곳 |
| --- | --- |
| 모두 | DNS(`kube-system`의 `k8s-app=kube-dns`, 53) |
| 웹 | BFF Pod 3002 |
| BFF | PostgreSQL 5432, Redis 6379 |
| 마이그레이션 Job, 소유자 운영 명령의 Job | PostgreSQL 5432 |

- 기본으로 막는 규칙과 DNS, 웹의 길은 `deploy/k8s/base/network-policy.yaml`에 있다. DB와 Redis의 자리는 환경마다 달라 overlay의 `data-store-egress.yaml`이 연다. 이 파일을 빠뜨리면 새 BFF Pod가 준비되지 않아 롤아웃이 멈추고 옛 Pod가 남는다.
- **BFF가 새로운 곳에 붙어야 하면(메일, 외부 API, AWS API) 길을 먼저 연다.** 잊으면 그 연결이 시간 초과로 실패한다. overlay의 `data-store-egress.yaml` 옆에 규칙을 더하고 `scripts/ci/check-egress-policies.ts`의 표도 고친다.
- `tooday`에 직접 띄운 디버깅용 Pod도 DNS 말고는 나가지 못한다. DB나 Redis를 볼 때는 BFF Pod에서 `kubectl exec`로 한다.
- 웹은 BFF를 `http://bff:3002`로 부른다. VPC CNI에서 서비스 주소로 나가는 길은 [서비스의 포트가 컨테이너의 포트와 같고, 서비스의 selector가 규칙의 라벨을 모두 담아야](https://docs.aws.amazon.com/eks/latest/userguide/cni-network-policy.html) 열린다.

### 정책이 켜져 있는지 확인하기

첫 배포 뒤와, VPC CNI를 올리거나 설정을 바꾼 뒤에 한다. 롤아웃이 끝나고 옛 Pod가 모두 없어진 뒤에 돌린다. 같은 DB 주소에 BFF와 웹에서 함께 붙어 본다. 주소는 BFF Pod에서 읽어 표준 입력으로만 넘기고 화면에 찍지 않는다. 명령의 인자에 적으면 쿠버네티스 감사 로그에 남는다.

```bash
probe='
  const [host, port] = require("node:fs").readFileSync(0, "utf8").trim().split(" ");
  const socket = require("node:net").connect(Number(port), host);
  const end = (result) => { console.log(result); process.exit(); };
  socket.on("connect", () => end("열림"));
  socket.on("error", (error) => end("확인하지 못함 " + error.code));
  setTimeout(() => end("막힘"), 3000);'
database() {
  kubectl exec -n tooday deploy/bff -- bun -e '
    const { hostname, port } = new URL(process.env.DATABASE_URL);
    console.log(hostname, port || 5432);'
}
for app in bff:bun web:node; do
  for pod in $(kubectl get pod -n tooday -l "app.kubernetes.io/name=${app%:*}" -o name); do
    echo "$pod $(database | kubectl exec -i -n tooday "$pod" -- "${app#*:}" -e "$probe")"
  done
done
```

| BFF | 웹 | 뜻 |
| --- | --- | --- |
| 열림 | 막힘 | 정상이다 |
| 열림 | 열림 | 규칙이 걸리지 않는다. 아래를 본다 |
| 막힘 | 막힘 | 이것으로는 알 수 없다. DB나 네트워크가 원래 막혔거나 `data-store-egress.yaml`의 대역이 틀렸다. BFF부터 고치고 다시 한다 |

`확인하지 못함`이 나오면 DNS나 DB부터 본다. Pod마다 결과가 다르면 그 Pod의 노드를 본다. 규칙은 노드마다 도는 `aws-node`가 건다.
규칙이 걸리지 않으면 두 가지를 본다. 네트워크 정책은 `deploy/terraform/main.tf`의 `enableNetworkPolicy`가 켠다.

- `kubectl get policyendpoints -n tooday`에 규칙이 [있는지](https://docs.aws.amazon.com/eks/latest/userguide/network-policies-troubleshooting.html).
- `kubectl get daemonset aws-node -n kube-system -o yaml`에서 `aws-eks-nodeagent` 컨테이너의 인자가 `--enable-network-policy=true`인지.

### 규칙이 필요한 길을 막았을 때

BFF가 DB나 다른 곳에 시간 초과로 붙지 못하는데 원인이 규칙이면 아래 순서로 한다.

1. **급하면 모두 여는 규칙 하나를 더한다.** 규칙은 [서로 더해질 뿐이고 순서가 없어](https://kubernetes.io/docs/concepts/services-networking/network-policies/) 있던 규칙을 지우지 않아도 바로 열린다.
   ```bash
   kubectl create -n tooday -f - <<'YAML'
   apiVersion: networking.k8s.io/v1
   kind: NetworkPolicy
   metadata:
     name: emergency-allow-egress
   spec:
     podSelector: {}
     policyTypes: ["Egress"]
     egress:
       - {}
   YAML
   ```
   Argo CD는 자기가 만든 리소스만 [추적하므로](https://argo-cd.readthedocs.io/en/stable/user-guide/resource_tracking/) 이 규칙을 지우지 않는다. 있던 규칙을 `kubectl`로 고치거나 지우면 `selfHeal`이 되돌린다.
2. Git에서 모자란 길을 더하고 `scripts/ci/check-egress-policies.ts`의 표도 고쳐 배포한다.
   - 규칙을 모두 걷어야 하면 나가는 규칙과 그 검사만 지운다. **BFF Service의 포트와 `BFF_INTERNAL_URL`은 3002로 둔다.** Git에서 지운 규칙은 Argo CD가 클러스터에서도 지운다(`deploy/argocd/production.yaml`의 `prune: true`).
   - **1의 규칙이 있는 동안 지운다.** 규칙은 하나씩 지워지고, 남은 규칙이 하나라도 있으면 그 규칙이 열지 않은 길은 막힌다. 막는 규칙부터 지워도 같다. kind에서 1의 규칙 없이 지우면 어느 순서로든 BFF에서 DB로 가는 새 연결이 막히는 틈이 있었고, 1의 규칙이 있으면 없었다.
3. `kubectl delete networkpolicy -n tooday emergency-allow-egress`로 1의 규칙을 지운다. 그 전까지는 웹도 DB와 인터넷에 붙을 수 있다.

**T291의 PR을 통째로 되돌리지 않는다.** Service의 포트는 웨이브 0에서, 웹은 웨이브 1에서 바뀐다. 새 웹이 뜰 때까지 옛 웹이 없어진 포트를 불러 SSR이 500이 된다(kind에서 쟀다). 웹의 상태 확인은 그동안에도 통과한다. T291 전의 코드로 배포한 환경에 처음 적용할 때도 같다. 80과 3002를 함께 열어 둔 뒤 되돌려도 마지막에 Service가 먼저 바뀌어 같은 일이 난다.

### CI가 보는 것과 한계

`scripts/ci/check-egress-policies.ts`가 렌더한 production overlay와 `deploy/k8s/operations`의 워크로드마다 나갈 수 있는 곳을 계산해 표와 비교한다. 규칙의 글자가 아니라 결과를 본다.

- 워크로드를 더하고 표에 적지 않거나, 규칙이 고르는 Pod나 대역, 포트가 달라지면 실패한다. `policyTypes`를 적지 않은 규칙, `hostNetwork`를 쓰는 Pod, 검사가 모르는 키와 operator(`In`만 읽는다)도 실패한다.
- 고르는 워크로드가 없는 규칙도 실패한다. 쿠버네티스가 Pod에 스스로 붙이는 이름표(`pod-template-hash`, `job-name`)는 매니페스트에 없어서, 그 이름표를 고르는 규칙은 무엇을 여는지 계산할 수 없다.
- 웹 컨테이너가 실제로 받는 `BFF_INTERNAL_URL`이 `http`이고, 가리키는 Service가 BFF Pod의 같은 포트로 이어지는지 본다. 어긋나면 두 앱의 상태 확인은 통과하고, 웹과 API의 호스트가 같은 구성의 SSR만 실패하기 때문이다.
- VPC CNI는 [Pod 이름의 마지막 `-` 앞부분이 같으면 같은 규칙을 건다](https://docs.aws.amazon.com/eks/latest/userguide/cni-network-policy.html). 매니페스트의 워크로드끼리 겹치면 실패한다. `kubectl run`으로 띄우는 Pod는 보지 못하니 `bff-migrate-debug`처럼 Job의 이름으로 시작하는 이름을 쓰지 않는다.

막지 못하는 것과 보지 않는 것:

- VPC CNI의 기본(standard) 모드에서 새 Pod는 규칙이 걸리기 전까지 [모두 나갈 수 있다](https://docs.aws.amazon.com/eks/latest/userguide/cni-network-policy-configure.html).
- DB와 Redis의 길은 VPC 대역으로 연다. 5432와 6379 포트라면 VPC 안의 다른 주소에도 닿는다.
- CI는 이 대역이 `bff-ingress`가 여는 대역과 같은지만 본다. 둘을 함께 넓히면 통과한다.
- Pod가 도는 노드와의 통신은 [규칙과 상관없이 열려 있다](https://kubernetes.io/docs/concepts/services-networking/network-policies/). DNS로 데이터를 실어 내보내는 것도 막지 못한다.
- `deploy/k8s/operations`에서 `Deployment`, `Job` 같은 기본 워크로드가 아닌 것(`List`로 감싼 Job, Argo `Rollout`)은 보지 않는다. 로컬 overlay도 보지 않는다.
- **실제 EKS에서는 확인하지 못했다.** kind에서 확인했다([T291](../tasks/T291-narrow-egress.md)).

## 컨테이너 로그 (T239)

`tooday` 네임스페이스 컨테이너(BFF·웹·마이그레이션)의 표준 출력과 표준 오류를 CloudWatch Logs 로그 그룹 하나에 모은다. Pod나 노드가 사라져도 보관 기간 동안 남는다.

```
BFF·웹·마이그레이션 ─▶ 노드의 로그 파일(/var/log/pods) ─▶ Fluent Bit(노드마다 하나, kube-system)
                                                              │ 노드 디스크 버퍼(최대 500M)
                                                              ▼ HTTPS
                          CloudWatch Logs /tooday-<environment>/containers, 스트림 tooday.<Pod>.<컨테이너>
```

- **설정 위치**: 로그 그룹과 권한은 `deploy/terraform/container-logs.tf`, 수집기 릴리스는 `addons.tf`의 `fluent_bit_collector`, 수집기 설정은 `fluent-bit-collector-values.yaml`이다.
  그룹 이름은 `terraform output container_log_group`이 알려 준다. 조회 방법은 [침해 대응 런북 4절](../security/incident-response.md#4-로그에서-이벤트-찾기)에 있다. 로컬 kind에는 수집기를 띄우지 않는다.
- **레코드 모양**: 앱이 찍은 JSON 줄은 그 JSON 그대로 들어간다. JSON 객체가 아닌 줄은 `log`에 원문이, `stream`에 `stdout`이나 `stderr`가 들어간다. 이벤트 시각은 노드가 그 줄을 적은 시각이다.
  한글은 저장된 원문(`@message`)에 `\uXXXX`로 들어간다. JSON 객체 뒤에 다른 글자가 붙은 줄은 객체만 남고 뒤 글자는 버려진다. 로그를 잰 111개 상황에서 `{`로 시작한 줄 366개에는 그런 꼴이 없었다.
- **보관**: 120일(`container_log_retention_days`) 뒤 CloudWatch Logs가 지운다. ALB 액세스 로그와 같은 하한(연속한 3개월의 최장 92일)을 따르고, CloudWatch Logs는 정해진 일수만 받아서 그 가운데 92 이상인 가장 작은 값을 쓴다.
  기한이 지난 로그는 보통 72시간 안에 지워지고 더 걸릴 수도 있다(PutRetentionPolicy API). 저장은 서비스 기본 암호화, 전송은 TLS다. 고객 관리 KMS 키는 쓰지 않는다.
- **권한**: 수집기는 이 그룹에 스트림을 만들고 쓰는 것만 할 수 있다(Pod Identity 역할의 `logs:CreateLogStream`·`logs:PutLogEvents`). 그룹을 만들거나 지우거나 읽거나 보관 기간을 바꾸지 못한다.
  쿠버네티스 API 토큰과 권한은 없고, 노드에서는 두 로그 폴더를 읽기 전용으로 보고 자기 버퍼 폴더(`/var/fluent-bit/data`)에만 쓴다. 로그를 읽는 것은 계정의 IAM 권한으로만 한다.
- **담기는 것**: BFF 보안 이벤트의 IP·`userId`·`emailHash`·`origin`, 요청 로그의 경로(쿼리 문자열 없음)·상태·시간, 운영 로그와 오류의 문구·스택이다. IP와 `userId`는 개인정보로 다룬다.
  요청한 사람이 고른 글자도 남는다. 허용되지 않은 출처를 막은 이벤트(`forbidden_origin`)의 `origin`, 형식이 맞으면 그대로 이어받는 `X-Request-Id` 값(`requestId`), 요청 경로, 오류 문구에 실린 id가 그렇다. 오류 문구에는 설정 파일의 경로도 남을 수 있다. 비밀번호·토큰·쿠키·원문 이메일·사용자 이름·태스크 제목·프로젝트 이름은 정해 둔 111개 상황을 재서 하나도 남지 않는 것을 확인했다.
  계정을 지운 사용자의 `userId`와 IP도 보관 기간 동안 남는다.
  로그를 찍는 라이브러리를 더하거나 올리면 다시 잰다(방법과 결과는 [T239](../tasks/T239-container-logs-to-cloudwatch.md)). 비밀값이 나오면 수집기에서 거르지 않고 찍는 쪽을 고친다. 노드 파일과 `kubectl logs`에는 그대로 남기 때문이다.
- **지울 때**: 로그 그룹은 삭제 보호가 켜져 있다. `deletion_protection_enabled = false`를 먼저 apply한 뒤 지운다. 인자를 빼는 것으로는 꺼지지 않는다(aws provider `aws_cloudwatch_log_group` 문서).

### 수집이 멈췄을 때

앱은 수집기를 부르지 않으므로 수집이 멈춰도 요청 처리에는 영향이 없다. 로그는 노드 파일에 쌓이고, 수집기가 다시 뜨면 읽던 자리부터 이어 보낸다.
노드 파일은 컨테이너마다 10Mi 파일 5개까지만 남고(kubelet 기본값) Pod가 지워지면 함께 없어지므로, 멈춘 동안 그보다 많이 찍거나 지워진 Pod의 로그는 잃는다.

**수집기 Pod가 Ready여도 전송은 막혀 있을 수 있다.** 상태 검사(`/api/v2/health`)는 재시도 중인 묶음을 실패로 세지 않고, 수집기는 포기하지 않고 계속 재시도한다(`retry_limit: no_limits`).

| 상황 | 로그 | 수집기 Pod | 수집기 자신의 로그에 남는 문구 |
| --- | --- | --- | --- |
| AWS에 닿지 못함, 권한 거부, 요청 제한 | 버퍼에 두고 약 1분 안의 간격으로 계속 재시도한다(`scheduler.cap: 60`) | Ready | `failed to flush chunk … retry in … seconds` |
| 버퍼 500M이 참 | 가장 오래된 묶음부터 버린다 | Ready | `evicted from output queue to make room` |
| 로그 그룹이 없음 | 이미 쓰던 스트림마다 묶음 하나를 재시도 없이 버리고, 그 뒤 로그는 버퍼에 두고 계속 재시도한다. 그룹이 다시 생기면 보낸다 | Ready | ``Log Group … not found and `auto_create_group` disabled`` |
| 로그 스트림이 지워짐 | 그 스트림으로 가던 묶음을 재시도 없이 버리고, 다음 묶음부터 스트림을 다시 만든다 | 60초에 5개를 넘게 버리면 NotReady | `Rejecting the chunk without retry` |

모두 임시 클러스터에서 가짜 CloudWatch Logs 서버를 끄거나 그 오류를 답하게 해서 확인했다. 권한 거부·요청 제한·로그 그룹 없음은 90초 동안 쟀고, 실제 AWS의 응답은 아니다. NotReady가 되는 조건은 Fluent Bit 소스로 확인했다.

- 모든 노드에서 멈춘 것은 BFF 준비 경보로 안다(아래 "운영 경보"). BFF는 probe 요청(5초·10초마다)도 로그로 남기므로 정상이면 끊기지 않는다.
- 노드 하나만 막힌 것은 이 경보로는 알 수 없다. 의심되면 두 단계로 확인한다.
  1. Logs Insights에서 BFF 스트림마다 마지막 로그가 도착한 시각을 보고, 떠 있는 BFF Pod의 노드(`kubectl get pods -n tooday -o wide`)와 비교한다. BFF Pod가 없는 노드는 이 방법으로 알 수 없다.
     지워진 Pod의 스트림도 함께 나오므로, 떠 있는 Pod의 스트림만 본다.
     ```
     filter @logStream like /^tooday\.bff-.+\.bff$/
     | stats max(@timestamp) as last by @logStream
     | sort last asc
     ```
  2. 그 노드에 있는 수집기 Pod(`kubectl get pods -n kube-system -l app.kubernetes.io/name=fluent-bit-collector -o wide`)의 `kubectl logs`에서 위 표의 문구를 찾는다.

### 확인한 것과 한계

- **CI 고정**: 로그 그룹의 이름·클래스·보관·삭제 보호, 수집기 권한, Pod Identity 연결, 릴리스 버전, `fluent-bit-collector-values.yaml`의 값 전체(수집 설정, 읽는 폴더, 우선순위, 뜨는 노드, 자원)를 `deploy/terraform/tests/container_logs.tftest.hcl`이 `terraform test`로 고정한다.
  두 가지는 보지 못한다. 하나는 `main.tf`가 수집기 역할에 다른 정책 문서를 넘기거나 더하는 것이다. 역할 모듈이 정책 내용을 출력하지 않는다.
  다른 하나는 `addons.tf`의 릴리스가 `depends_on`으로 Pod Identity 연결을 기다리는 것이다. `terraform test`는 `depends_on`을 읽지 못한다. EKS는 연결이 있는 ServiceAccount의 Pod를 새로 띄울 때 자격 증명 설정을 넣으므로(EKS 사용자 가이드 "How EKS Pod Identity works"), 연결보다 먼저 뜬 수집기 Pod는 다시 띄워야 한다.
  설정한 대로 로그가 모이는지는 CI가 보지 않는다. 쿠버네티스 1.37 임시 클러스터와 가짜 CloudWatch Logs 서버로 한 번 실측했다([T239](../tasks/T239-container-logs-to-cloudwatch.md)). 차트 버전이나 수집기 설정을 바꾸면 다시 실측한다.
- **실제 AWS에서는 확인하지 못했다.** Pod Identity 자격 증명, IAM 판정, 실제 `PutLogEvents` 응답이 그렇다. 첫 배포 때 런북의 조회 예로 로그가 들어오는지 확인한다.
- 전송이 막힌 상황은 3분, 노드 하나에 약 680MB까지만 쟀다. 그보다 긴 장애의 동작은 재지 않았다. 막힌 동안 수집기의 메모리 사용량이 한도(256Mi) 가까이 보이는 것은 버퍼 파일의 페이지 캐시 때문이고, 잰 범위에서는 재시작하지 않았다.
- 디스크 버퍼는 CI 러너의 디스크에서만 쟀다. 노드의 EBS 볼륨처럼 더 느릴 수 있는 디스크에서 버퍼 쓰기가 밀리는 경우는 재지 않았다.
- 최소 한 번 보내는 방식이라 같은 줄이 두 번 있을 수 있다. 노드가 갑자기 사라지면 아직 보내지 않은 줄을 잃는다.
- JSON이 아닌 여러 줄 오류(웹의 스택)는 한 줄이 이벤트 하나로 나뉜다. 같은 스트림을 시각 순서로 이어 읽는다.
- 새 로그 파일은 10초마다 찾는다(`refresh_interval`). 그보다 짧게 살다 지워진 Pod의 로그는 놓칠 수 있다.
- 노드 하나만 막히거나 버퍼가 넘쳐 로그를 버리는 것을 자동으로 알리는 신호는 없다. 수집기의 지표(`fluentbit_output_retries_total`, `fluentbit_output_dropped_records_total`)에는 나오지만 지금은 지표를 모으는 곳이 없다.
- 모으지 않는 것: `tooday` 밖의 컨테이너, 노드와 kubelet, `kubectl exec`로 실행한 명령의 출력.
- 웹이 화면을 준비하다 실패해 오류 화면(HTML 500)을 내면 `ssr_route_failed` 한 줄이 남는다(T243). 한 요청에서 여러 조회가 함께 실패하면 500을 만든 오류 하나만 남고, 조회가 끝나기 전에 요청한 쪽이 연결을 끊으면 남지 않는다.
  준비한 데이터를 화면에 싣다가 실패한 JSON 500에는 이 줄이 없고 라이브러리가 찍는 여러 줄 오류가 남는다. 필드와 조회 방법은 [침해 대응 런북 4절](../security/incident-response.md#4-로그에서-이벤트-찾기)에 있다.
- 클러스터에서 `tooday`에 Pod를 띄울 수 있는 사람은 가짜 줄을 남길 수 있다. 계정에서 보관 기간이나 삭제 보호를 바꿀 권한이 있는 사람은 로그를 일찍 지울 수 있다.
  삭제 보호가 로그 스트림을 하나씩 지우는 것까지 막는지는 AWS 문서에 분명하지 않다. API 문서(PutLogGroupDeletionProtection)는 "blocks all deletion operations"라고만 적는다.
- 수집기의 상태·지표 포트(2020)는 클러스터 안에서 열려 있다. 로그 내용은 그 포트로 나가지 않는다.
- 차트 서명과 수집기 이미지의 다이제스트는 확인하지 않는다.

## Redis

- 클러스터 모드 비활성(단일 샤드). 리프레시 회전 Lua가 여러 키를 한 번에 다룬다(T063).
- `maxmemory-policy noeviction`. 세션 키가 메모리 압박에 밀려나지 않는 대신, 메모리가 차면 쓰기가 실패한다.
  CloudWatch `DatabaseMemoryUsagePercentage` 80% 경보를 둔다.
- Redis 장애 동안: 세션을 확인하지 못해 로그인한 사용자의 요청이 503(`SERVER_BUSY`)이 된다(T293). BFF가 4초 안에서 다시 물으므로
  약 3.8초까지의 멈춤은 요청이 늦어질 뿐 이어지고, 그보다 길면 요청마다 3.3~4.3초 뒤에 503이다. 액세스 토큰이 만료된 요청은 401이고
  뒤이은 갱신이 500이다. 웹은 두 경우 모두 로그아웃하지 않는다(T065). 열어 둔 채 가만히 둔 화면은 스스로 다시 읽는다. 장애 중에 새로 열거나 옮긴 화면은
  오류 화면에 남아 Redis가 돌아온 뒤 새로 고쳐야 한다. 까닭은 `session_check_failed`에 남는다.
  SSE는 503 대신 200에 재접속 대기만 받고 닫혀, 5~25초를 기다렸다 다시 묻는다(T334). T293 전에는 401이어서 새로 연 화면이 로그인 화면이었다.
  로그아웃도 4초 안에서 다시 하므로 3.8초 멈춤은 넘기고, 4.5초 멈춤에서는 약 4.3초 뒤에 500이다(T307). 다시 하지 않는 로그인은 2.5초, 갱신은 1.5초 멈춤부터 500이다.
  연결이 끊긴 장애는 Redis가 돌아온 뒤 다시 붙는 시간이 더 들어, 3.8초에도 로그아웃과 사용자 확인이 실패했다.
  레이트 리밋은 Pod별 메모리 카운트로 대체된다. 장애가 끝나면 SSE는 스스로 다시 붙는다.
  위의 5~25초는 세션을 확인하지 못했을 때다. 200이 아닌 답(액세스 토큰이 만료된 401, ALB의 502와 503)을 받은 SSE는 웹이 갱신을 한 번 부르고,
  그래도 붙지 못하면 최대 60초 지터 백오프로 멈추지 않고 다시 연다(T130).
- BFF는 포트를 열기 전에 `REDIS_URL`로 PING을 한 번 보낸다(T263).
  - Redis가 계정이나 비밀번호를 거절하면(`WRONGPASS`, `NOAUTH`) 뜨지 않는다. 마지막 로그가 `process_fatal_error`이고 거절한 이유가 있다.
    롤링 배포는 멈추고 옛 Pod가 남는다. 그동안 HPA나 노드 교체로 새로 만드는 Pod도 뜨지 못한다.
    `REDIS_URL`을 고친 뒤 `kubectl rollout restart -n tooday deployment/bff`로 다시 띄운다.
  - 그 밖의 실패(붙지 못함, 답 없음, 연결 수 초과, 데이터를 읽는 중)는 5초까지만 기다리고 이유를 `redis_credentials_unverified`(warn)에 남기고 뜬다.
    Redis에 붙지 못하면 뒤이은 동기화 구독도 5초를 기다려 약 10초 늦게 뜬다.
  - 떠 있는 Pod에서는 이 확인을 하지 않는다. 도는 중에 Redis가 인증을 거절해도 Pod는 끝나지 않는다.
- 각 Pod의 동기화 구독 연결(Pod 사이 변경 신호·세션 폐기 알림)도 아래 명령 연결과 같은 점검을 쓴다. 5초마다 PING을 보내고,
  5초 안에 답하지 않거나 오류로 답하면 그 연결을 닫고 새로 붙는다(연결이 멈춘 뒤 늦어도 약 10초 안에 알아차린다).
  닫는 것은 그 PING을 보낸 연결이 아직 열려 있을 때뿐이다. 기다리는 사이 이미 끊겼거나 다른 연결로 바뀌었으면 멈춤만 남기고 닫지 않으며,
  다시 붙는 일은 진행 중인 재연결이나 다음 점검에 맡긴다(T192).
  새로 붙으면 구독을 다시 걸고 로컬 구독자에게 따라잡기 신호를 1회 보낸다(T183, T189). 이때 `redis_connection_unresponsive`
  (warn, `connection: sync-subscribe`), 구독을 다시 걸면 `sync_broker_resubscribed`(info)가 찍힌다. Redis가 멈춰 연결이 끊긴 것으로
  보이는 동안에는 `sync_broker_subscribe_failed`가 분당 한 줄씩 남고, 다시 붙지 못한 채 상한을 넘기면 `redis_connection_unresponsive`가 한 줄 더 남는다.
  `redis_connection_recovered`(info)는 그 연결이 다시 PING에 답할 때 남는다. 끊겼던 연결(Redis 정지 등)도 다시 붙은 뒤 같은 점검에서
  PING 답을 확인하고 남긴다(T190). 연결은 되지만 명령을 받지 못하는 동안(아래 Lua BUSY)에는 남지 않는다.
  PING 답과 구독은 별개라, 구독이 다시 걸렸는지는 `sync_broker_resubscribed`로 본다. 서로 기다리지 않으므로 두 줄의 순서는 정해져 있지 않다(T271).
  기동 때 구독에 실패한 Pod도 나중에 구독이 걸리면 같은 줄을 남기고 따라잡기 신호를 보낸다(T272). 처음부터 구독이 걸린 기동에는 이 줄이 없다.
  T190 전에는 끊겼던 연결이 다시 붙기만 해도(BUSY 중에도) `redis_connection_recovered`가 남았다.
  T189 전에는 브로커가 같은 점검을 따로 해서 같은 상황이 `sync_broker_heartbeat_failed`(분당 1줄)로 남았다.
  T183 전에는 서버 노드가 교체되거나 네트워크가 끊겨 연결이 반쯤 열린 채 남으면
  연결은 연결됨으로 보이는 채로 그 Pod가 다른 Pod의 변경 신호와 세션 폐기 알림을 받지 못했다.
- 명령 연결(세션 cutoff 캐시·리프레시 토큰·레이트 리밋·SSE 슬롯·동기화 발행, 운영 명령 `revoke-sessions`)도 5초마다 PING을 보낸다.
  5초 안에 답하지 않거나 오류로 답하면(예: BUSY) 그 연결을 닫고 바로 새로 붙는다(연결이 멈춘 뒤 늦어도 약 10초, T184). 그 사이 그 연결의 명령은 지금처럼
  1초 상한 오류로 실패하고, 닫는 순간 기다리던 명령은 연결 닫힘 오류로 실패한다. 새 연결을 기다리는 명령은 대기열에서 기다리다
  1초를 넘기면 상한 오류로 실패한다. 호출부는 Redis 장애와 같은 대체 경로(503·메모리 카운트)로 받는다.
  이때 `redis_connection_unresponsive`(warn, `connection`에 연결 이름), 다시 응답하면 `redis_connection_recovered`(info)가
  연결마다 상태가 바뀔 때 한 번씩 찍힌다. T184 전에는 OS TCP 재전송 한도(Linux 기본 약 15분, 실측 약 15.6분)까지 연결이
  연결됨으로 보였고, 그동안 그 Pod의 인증 확인·리프레시·레이트 리밋이 1초 상한 오류를 냈다.
  PING을 기다리는 사이 서버가 연결을 끊었으면(PING이 연결 닫힘 오류로 바로 실패) 구독 연결과 같이 닫지 않고 클라이언트의 자동 재연결에 맡긴다(T192).
- 서버가 바쁠 때 PING이 실패하는 경우는 둘이다. PING이 실패한 연결은 새로 열리고, 명령은 T184 전처럼 오류로 끝나며
  (닫는 순간 기다리던 명령은 연결 닫힘 오류) 명령 연결마다 로그가 2줄 남는다. PING은 `loading`·`allow-busy` 플래그가 없는 명령이다.
  동기화 구독 연결은 마지막 항목처럼 로그가 다르다.
  - Lua 스크립트가 `busy-reply-threshold`(기본 5초)를 넘기면 그 뒤 PING은 BUSY 오류를 받는다.
    복제본 동기화처럼 연결된 채 LOADING이 오면 Redis 문서상 PING이 LOADING 오류를 받아 BUSY와 같다(이 경우는 실측하지 않음).
  - `KEYS` 같은 긴 명령은 PING이 차례를 기다리므로, PING을 보낸 뒤 5초 넘게 이어질 때만 새로 연다.
    막힘이 5~10초면 PING 시점에 따라 일부 연결, 10초 넘으면 모든 연결이 새로 열린다.
  - 동기화 구독 연결(`sync-subscribe`)은 Lua BUSY에도 PING이 BUSY 오류로 끝나지 않고 답 없이 상한을 넘긴다(`message`는 ping timeout).
    Bun 클라이언트는 구독 모드에서 오류 응답을 받으면 연결을 닫고, 기다리던 PING은 답 없이 상한을 넘긴다.
    로그는 실측(Lua 14초) 순서로 `redis_connection_unresponsive` → BUSY가 끝난 뒤 `redis_connection_recovered`와
    `sync_broker_resubscribed` 한 줄이다. 그 사이 BUSY 중에 다시 건 SUBSCRIBE가 BUSY 오류를 받거나 답을 받지 못해
    `sync_broker_subscribe_failed`(`message`는 BUSY 오류 또는 subscribe timeout)가 한 줄 남는다(실측 3회 모두). 줄 순서는 점검 시각에 따라 다르다(T192).
    T192 전에는 늦은 PING 상한이 브로커가 다시 붙이던 연결을 닫아 `sync_broker_subscribe_failed`의 원인이 `Connection closed`로 남았고,
    `sync_broker_resubscribed`가 두 번 남기도 했다.
    긴 명령(실측 `DEBUG SLEEP 9`)은 `redis_connection_unresponsive` → `sync_broker_resubscribed` → 다음 PING에 `redis_connection_recovered` 3줄이었다. 뒤의 두 줄은 순서가 바뀔 수 있다.
  재시작 직후 데이터를 읽는 동안은 PING 실패가 아니라 끊긴 연결이 다시 붙지 못하는 경우다. 기존 연결이 끊기고 새 연결이
  읽기가 끝날 때까지 붙지 않는다(`message`는 connect timeout, 실측 Redis 7.0.15).
  평상시 `redis_connection_unresponsive`가 찍히면 `message`로 상한 초과인지 BUSY·LOADING 같은 오류인지 가르고 그런 명령이 있는지 본다.

### Redis 토큰 회전 (T256)

1. `deploy/terraform/variables.tf`의 `redis_auth_token_version` 기본값을 하나 올려 커밋하고 apply한다. 새 토큰이 `tooday/production/redis-auth`에 쓰이고 ElastiCache에 더해진다. 옛 토큰도 아직 통하므로 떠 있는 Pod는 그대로 돈다. 계획에 `bff`의 버전이 나오면 멈춘다(위 "Terraform 상태와 비밀" 절).
2. **새 토큰으로 Redis에 붙는지 확인한다.** `PONG`이 나와야 다음으로 간다. 떠 있는 Pod 안에서 토큰만 바꿔 붙어 본다. 토큰은 표준 입력으로 넘긴다. 명령의 인자에 적으면 셸 기록과 쿠버네티스 감사 로그에 남는다. 이 명령은 로컬 kind에서 확인했고 ElastiCache에서는 확인하지 못했다.
   ```bash
   aws secretsmanager get-secret-value --secret-id tooday/production/redis-auth --query SecretString --output text |
     kubectl exec -i -n tooday deploy/bff -- bun -e '
       const url = new URL(process.env.REDIS_URL);
       url.password = (await Bun.stdin.text()).trim();
       const redis = new Bun.RedisClient(url.href, { autoReconnect: false });
       console.log(await redis.ping());
       redis.close();'
   ```
   `WRONGPASS`가 나오면 Redis가 새 토큰을 모르는 것이다. apply를 다시 하거나 번호를 올리지 않고, 토큰을 직접 더한 뒤 `PONG`이 나올 때까지 다시 확인한다.
   ```bash
   aws elasticache modify-replication-group --replication-group-id tooday-production \
     --auth-token "$(aws secretsmanager get-secret-value --secret-id tooday/production/redis-auth --query SecretString --output text)" \
     --auth-token-update-strategy ROTATE --apply-immediately
   ```
3. `tooday/production/bff`의 `REDIS_URL`에서 비밀번호를 `redis-auth`의 값으로 바꾸고, `bff-secrets`를 새로 읽게 한 뒤(아래 "JWT 서명 키 회전" 절의 `force-sync`) `kubectl rollout restart -n tooday deployment/bff`로 Pod를 다시 띄운다.
4. `kubectl rollout status -n tooday deployment/bff`가 성공하고 `terminationGracePeriodSeconds`(지금 40초)가 지나면, 2의 `modify-replication-group`을 `ROTATE` 대신 `SET`으로 돌려 옛 토큰을 거둔다.

- **2를 건너뛰지 않는다.** apply가 Redis를 바꾸다 실패해도 공급자는 새 번호를 상태에 적는다(aws 공급자 6.75.0). 다시 apply하면 `No changes`로 끝나는데 Redis는 새 토큰을 모를 수 있다. 그 토큰을 받은 새 Pod는 뜨지 않고 옛 Pod가 남아(위 "Redis" 절, T263) 3의 배포가 멈춘다. BFF가 기동할 때 5초 안에 Redis에 물어보지 못하면 틀린 토큰으로도 뜨므로, 이 확인이 2를 대신하지 않는다.
- ROTATE는 옛 토큰을 남기고 새 토큰을 더한다. 1의 apply도 이 방식이다. SET 뒤에는 토큰 하나만 통한다([AWS 문서](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth.html)).
- **토큰이 샜으면 4까지 해야 옛 토큰이 막힌다.** 이미 열린 연결을 SET이 끊는지는 AWS 문서에 없다.
- 3을 마치기 전에 1을 다시 하지 않는다. ElastiCache는 최근 토큰 둘만 받으므로 Pod가 쓰는 토큰이 없어진다.
- 4는 Terraform으로 하지 않는다. 공급자는 번호가 바뀔 때만 쓰기 전용 토큰을 읽어서, 전략만 `SET`으로 바꾸면 빈 토큰을 보낸다(`replication_group.go`를 읽은 판단이다).
- `REDIS_URL`의 토큰만 콘솔에서 바꾸지 않는다. Redis가 모르는 값이면 새 Pod가 뜨지 않는다(T263). 옛 Pod는 남지만 배포가 멈추고 Pod를 늘리지 못한다.

## JWT 서명 키 회전 (3단계)

계획된 회전(유출 의심 없음)은 이 절차 하나로 한다. 유출이 의심되면 [침해 대응 런북 1.1](../security/incident-response.md#11-액세스-토큰-서명-키-bff_jwt_secret)의 긴급 회전을 따른다.

액세스 토큰은 현재 키(`BFF_JWT_SECRET`)로만 서명하고, 현재 키와 이전 키(`BFF_JWT_SECRET_PREVIOUS`)로 검증한다(`apps/bff/src/modules/auth/access-token.ts`).
롤링 배포 중에는 앞 단계 Pod와 새 단계 Pod가 함께 요청을 받는다. 아래 세 단계는 인접한 두 단계의 Pod가 서로 서명한 토큰을 검증하게 나눈 것이다.
현재 키와 이전 키를 한 번의 배포로 함께 바꾸면 롤링 중 옛 Pod가 새 키로 서명한 토큰을 검증하지 못해 401이 반복된다.

새 키는 예를 들어 `openssl rand -base64 48`로 만든다. 프로덕션에서는 32바이트 이상이어야 하고 개발용 기본값은 쓸 수 없다. `BFF_JWT_SECRET_PREVIOUS`가 현재 키와 같아도 기동이 실패한다.
`BFF_JWT_SECRET`·`BFF_JWT_SECRET_PREVIOUS`·`BFF_EMAIL_HASH_SECRET`은 값을 떼지 않고 그대로 키로 쓴다. 그래서 값의 앞뒤에 공백·줄바꿈이 있으면 모든 환경에서 기동이 실패한다(가운데 공백은 허용, 공백만 있으면 미설정으로 본다). 파일 내용은 흔히, `-n` 없는 `echo`와 `openssl rand -base64`·`-hex` 출력은 언제나 줄바꿈으로 끝나므로 그 줄바꿈을 빼고 넣는다.

각 단계는 앞 단계의 `kubectl rollout status deployment/bff`가 성공한 뒤 `terminationGracePeriodSeconds`(`deploy/k8s/base/bff.yaml`, 지금 40초)가 지나고 시작한다.
`rollout status`는 종료 중인 옛 Pod를 기다리지 않고 성공한다(Deployment `status.replicas`는 종료 중이 아닌 Pod 수다). 종료 중인 옛 Pod는 drain과 처리 중 요청을 마치는 동안 요청을 받고 토큰을 서명·검증할 수 있고, `terminationGracePeriodSeconds`가 지나면 남김없이 끝난다. 이 값을 바꾸면 단계 사이 대기도 함께 바뀐다.

1. Secrets Manager `tooday/production/bff`에 `BFF_JWT_SECRET_PREVIOUS=<새 키>`를 추가하고 배포한다. 서명은 옛 키 그대로이고, 검증은 새 키도 받는다.
2. `BFF_JWT_SECRET=<새 키>`, `BFF_JWT_SECRET_PREVIOUS=<옛 키>`로 바꾸고 배포한다. 서명이 새 키로 바뀌고, 옛 키로 서명한 토큰도 계속 검증한다.
3. 2단계가 끝난 시점(위의 rollout 성공 + `terminationGracePeriodSeconds`)부터 `BFF_ACCESS_TTL_MS` 설정값 + 5초가 지나면 `BFF_JWT_SECRET_PREVIOUS`를 지우고 배포한다.
   그 시점부터 옛 키로 서명하는 Pod가 없고, 검증은 만료 뒤 5초까지 받아 주므로 Pod 시계가 서로 맞으면 그 뒤에는 옛 키로 서명된 토큰 중 검증을 통과하는 것이 없다. 만료 시각은 서명한 Pod의 시계로, 거부 판단은 검증하는 Pod의 시계로 계산하므로 서명한 Pod의 시계가 앞서 있었다면 그 차이만큼 늦게까지 통과한다. 일찍 지우면 아직 만료되지 않은 옛 키 토큰이 401이 된다.

External Secrets는 1시간마다 값을 다시 읽는다. 즉시 반영하려면 ExternalSecret에
`force-sync` 어노테이션을 바꾸고 `kubectl rollout restart deployment/bff`로 Pod를 다시 띄운다.

## 운영 경보 (T259)

켜 둔 경보는 셋이다. 설정은 `deploy/terraform/alarms.tf`와 `deploy/terraform/api-health-check.tf`에 있고, 받으면 런북의 해당 절을 따른다.

| 경보 | 울리는 때 | 런북 |
| --- | --- | --- |
| `tooday-<environment>-api-unreachable` (T404, us-east-1) | 3분 내내 Route 53 점검이 밖에서 부른 `https://<API_HOST>/health`를 건강하지 않다고 봤다 | [API 밖 점검 경보](../security/incident-response.md#api-밖-점검-경보-t404) |
| `tooday-<environment>-bff-not-ready` (T397) | 5분 내내 BFF의 어느 Pod도 `/ready`에 200으로 답하지 않았다 | [BFF 준비 경보](../security/incident-response.md#bff-준비-경보-t397) |
| `tooday-<environment>-audit-retention-overdue` (T259) | UTC 날짜로 사흘 내내 감사 기록 정리가 끝나지 않았다 | [감사 기록 정리 경보](../security/incident-response.md#감사-기록-정리-경보-t259) |

```
BFF 로그 audit_events_pruned ─────▶ 지표 AuditRetentionFinished ─ 사흘 내내 없음 ─┐
BFF 로그 request(/ready, 200) ───▶ 지표 BffReady ─────────────── 5분 내내 없음 ───┤
                                                                                 ▼
                         메일 ◀─ SNS 토픽 tooday-<environment>-operations-alerts ◀─ 경보

Route 53 점검(세 리전) ─ https://<API_HOST>/health ─▶ 지표 AWS/Route53 HealthCheckStatus(us-east-1) ─ 3분 내내 0 ─┐
                                                                                                              ▼
                      메일 ◀─ SNS 토픽 tooday-<environment>-api-health-alerts(us-east-1) ◀─ 경보(us-east-1)
```

- **됐다는 줄이 없는 것을 본다.** 실패한 것, 돌지 않은 것, 로그가 모이지 않는 것이 모두 같은 경보로 온다. 로그가 모든 노드에서 끊기면 BFF 준비 경보가 먼저 울린다.
- **ALB 지표가 아니라 로그를 보는 까닭(T397)**: 준비되지 않은 Pod는 [EndpointSlice에서 빠지고, 컨트롤러가 그 변경을 받아 대상 그룹에서 뺀다](https://docs.aws.amazon.com/eks/latest/best-practices/load-balancing.html)(컨트롤러 소스: [고르는 곳](https://github.com/kubernetes-sigs/aws-load-balancer-controller/blob/v3.8.0/pkg/backend/endpoint_resolver.go), [빼는 곳](https://github.com/kubernetes-sigs/aws-load-balancer-controller/blob/v3.8.0/pkg/targetgroupbinding/resource_manager.go)). 빠진 대상은 [`UnHealthyHostCount`에 더해지지 않는다](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html).
  5xx 수는 요청이 올 때만 생겨서 아무도 쓰지 않는 시간의 장애가 보이지 않는다. 준비 점검은 쓰는 사람이 없어도 온다.
- **5분을 기다리는 까닭**: RDS의 주 서버 교체는 [보통 60~120초](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html)이고 그동안 `/ready`는 503이다. 스스로 끝나는 교체에는 울리지 않게 한다.
- **BFF 준비 경보가 못 보는 것**: 5분 안에 200이 한 번이라도 있으면 울리지 않는다.
  - 준비된 Pod가 하나라도 남은 장애, `/ready`는 200인데 요청이 실패하는 장애, ALB·DNS의 문제. ALB·DNS는 API 밖 점검 경보(아래)가 본다.
  - **Pod들이 준비된 뒤 죽기를 되풀이하는 장애.** 다시 뜰 때마다 200을 남긴다. Pod 둘이 준비된 지 5초 만에 죽기를 되풀이하면, 준비된 Pod가 있는 시간이 3.4%여도 6시간 동안 울리지 않는다(계산한 값, 조건은 [T397](../tasks/T397-bff-not-ready-alarm.md)).
  - kubelet의 제한 시간(3초)보다 늦게 나온 200. Pod는 준비되지 않은 것으로 치지만 로그에는 200으로 남는다.
- **API 밖 점검 경보(T404)**: Route 53이 도쿄(`ap-northeast-1`)·싱가포르(`ap-southeast-1`)·오리건(`us-west-2`)에서 점검기마다 30초 간격으로 `https://<api_host>:443/health`를 부르고, 본문에서 `{"status":"ok"}`를 찾는다. 사용자가 지나는 DNS → ALB 리스너 → Ingress의 호스트 규칙 → BFF를 그대로 지나므로, BFF 준비 경보가 못 보는 DNS 레코드, ALB와 리스너, 보안 그룹, Ingress 규칙의 문제를 본다. 문자열을 찾으므로 호스트 규칙이 틀려 웹이나 ALB 기본 동작이 답해도 실패로 본다.
  - [판정](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html): TCP 연결 4초, 연결 뒤 2초 안에 2xx·3xx, 그 뒤 2초 안에 본문 앞 5,120바이트에서 문자열. 세 번 잇달아 실패해야 건강하지 않은 것으로 바꾸고(`failure_threshold`), 건강하다는 점검기가 18% 이하면 건강하지 않다. 그 상태가 1분 지표 `HealthCheckStatus`에 3분 내내 0이거나 지표가 없으면 울린다.
  - `api_host`는 Ingress의 `<API_HOST>`와 같은 값이고 필수다. 적지 않으면 plan이 멈추므로, 이미 만든 환경은 `terraform.tfvars`에 더한다. 호스트 이름만 받는다(`https://`, 경로, 포트, 대문자를 적으면 plan이 거절한다).
  - **us-east-1에 있다.** Route 53의 지표는 [us-east-1에만 있어서](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/monitoring-health-checks.html) 경보와 토픽, 토픽 정책, 구독을 모두 그 리전에 둔다(자원마다 `region` 인수). 점검 자체는 전역 자원이다. 그래서 토픽이 운영 리전의 것과 따로 있고, 확인 메일도 따로 온다. 아래 명령에 `--region us-east-1`을 붙인다.
  - **못 보는 것**: 인증서. [HTTPS 점검은 인증서를 검사하지 않아](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html) 만료되거나 맞지 않아도 실패하지 않는다. 준비된 Pod가 하나도 없어도 `/health`는 답할 수 있다(`/health`는 DB·Redis를 보지 않는다). 이것은 BFF 준비 경보가 본다. 웹 호스트도 보지 않는다.
  - 점검 요청마다 BFF가 요청 로그를 한 줄 남긴다. 줄 수는 재지 않았다. BFF 준비 경보는 `/ready`만 세므로 이 줄로 풀리지 않는다.
- **받는 사람**: `terraform.tfvars`의 `operations_alert_emails`에 적는다. 이 파일은 저장소에 올리지 않는다. 비우면 plan이 거절한다. 적은 주소는 Terraform 상태와 계획 파일(`tfplan`)에 남고 plan과 apply의 화면에도 나온다.
  두 토픽 모두 주소마다 확인 메일의 링크를 눌러야 경보가 온다. 48시간 안에 누르지 않으면 AWS가 구독을 지우고, 다시 apply하면 확인 메일이 새로 온다([SNS 문서](https://docs.aws.amazon.com/sns/latest/dg/sns-email-notifications.html)). 메일 아래의 구독 취소 링크를 누르면 그 주소로는 오지 않는다.
- **메일은 상태가 바뀔 때만 온다.** 울릴 때 한 통, 풀릴 때 한 통이다. 고치지 않아도 다시 오지 않는다([CloudWatch 문서](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/AlarmThatSendsEmail.html)).
  구독을 확인하기 전에 울렸으면 그 메일은 나중에 확인해도 오지 않는다. 그래서 구독을 확인할 때마다(첫 배포, 주소를 더할 때, 확인 메일을 다시 받았을 때) 지금 상태를 본다. `ALARM`이면 런북을 따른다.
  ```sh
  aws cloudwatch describe-alarms --alarm-names tooday-production-bff-not-ready tooday-production-audit-retention-overdue --query "MetricAlarms[].[AlarmName, StateValue]" --output text
  aws cloudwatch describe-alarms --region us-east-1 --alarm-names tooday-production-api-unreachable --query "MetricAlarms[].[AlarmName, StateValue]" --output text
  ```
- **받는 곳을 더할 때**: 같은 토픽에 구독을 더한다. 경보는 고치지 않는다. 경보를 더할 때는 토픽 정책의 `aws:SourceArn`에 그 경보를 넣는다. 넣지 않으면 알림이 막힌다.
- **적용 순서**: 감사 기록 정리 경보는 T259가 든 앱을 먼저 배포하고, 로그 그룹에 `audit_events_pruned`가 보이면 `terraform apply`를 한다. 옛 이미지는 지운 것이 있을 때만 이 줄을 남기므로, 거꾸로 하면 정리가 잘 돌아도 경보가 울릴 수 있다. 앱만 T259 전으로 되돌려도 같다.
- **첫 배포**: Terraform이 먼저다. BFF 준비 경보는 앱이 뜰 때까지, API 밖 점검 경보는 DNS 레코드와 Ingress가 API 호스트를 뜬 BFF로 보낼 때까지 `ALARM`이고, 그 뒤 풀렸다는 메일이 온다. API 밖 점검 경보가 풀렸다는 메일로 점검, 지표, 경보, us-east-1 토픽이 이어진 것을 확인한다. 감사 기록 정리 경보는 만들고 48시간 동안 판단하지 않는다. apply한 다음 날(UTC)이 끝나기 전에 앱이 뜨면 울리지 않는다. 더 늦으면 한 번 울리고, 앱이 뜬 날이 지나면 풀린다.
- **메일이 오는지 확인**: 먼저 구독이 확인됐는지 본다. `PendingConfirmation`이면 아직 링크를 누르지 않은 것이다.
  ```sh
  aws sns list-subscriptions --query "Subscriptions[?ends_with(TopicArn, ':tooday-production-operations-alerts')].[Endpoint, SubscriptionArn]" --output text
  aws sns list-subscriptions --region us-east-1 --query "Subscriptions[?ends_with(TopicArn, ':tooday-production-api-health-alerts')].[Endpoint, SubscriptionArn]" --output text
  ```
  만들고 48시간이 지나 정상으로 바뀔 때도 풀렸다는 메일이 한 통 온다(AWS 문서로 따진 것이고 재지 않았다). 오지 않았거나 주소를 더했으면 경보를 한 번 울려 본다.
  메일이 오고, 원래 상태로 돌아가면 풀렸다는 메일이 온다. 돌아가는 데 한 시간쯤 걸릴 수 있다. 여러 날을 보는 경보는 [한 시간에 한 번 평가한다](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-evaluation.html). 이미 `ALARM`이면 상태가 바뀌지 않아 이 명령으로는 메일이 오지 않는다.
  ```sh
  aws cloudwatch set-alarm-state --alarm-name tooday-production-audit-retention-overdue --state-value ALARM --state-reason "메일 확인"
  ```
- **CI**: `deploy/terraform/tests/alarms.tftest.hcl`이 지표 필터, 경보의 조건, 토픽 정책, 구독을 고정한다. `deploy/terraform/tests/api_health_check.tftest.hcl`은 API 밖 점검의 값, 네 자원이 us-east-1에 있는지, 경보의 조건, 토픽 정책, 구독, `api_host`의 검증을 고정한다. `apps/bff/src/app.test.ts`는 `api-health-check.tf`의 경로와 문자열을 읽어 BFF가 그 경로에 200으로 답하고 본문 앞 5,120바이트에 그 문자열이 있는지 본다. `apps/bff/src/index.test.ts`는 BFF를 켜서 나온 로그에 `alarms.tf`가 세는 줄이 있는지, 503으로 답한 준비 점검과 `/health`는 세지 않는지 본다. 로그의 줄 이름이나 필드 이름을 한쪽만 바꾸면 실패한다.
- **실제 AWS에서는 확인하지 못했다.** 첫 배포에서 위의 확인을 한다.

## 경보 권장

아직 켜지 않은 것이다.

- ACM 인증서 만료([`AWS/CertificateManager` `DaysToExpiry`](https://docs.aws.amazon.com/acm/latest/userguide/cloudwatch-metrics.html)). API 밖 점검 경보는 인증서를 검사하지 않는다
- 웹 호스트를 밖에서 부르는 점검. API 밖 점검 경보와 같은 꼴로 둘 수 있다
- BFF 컨테이너가 다시 뜬 횟수. BFF 준비 경보가 못 보는, 준비된 뒤 죽기를 되풀이하는 장애를 본다
- BFF `/ready` 실패 Pod 수, 5xx 비율(ALB `HTTPCode_Target_5XX_Count`와 `HTTPCode_ELB_5XX_Count`. BFF가 답하지 못해 ALB가 스스로 만든 502·503·504는 [뒤의 것만 센다](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html). 앞의 것은 Redis 장애에도 오른다. T293 전에는 갱신의 500으로, 그 뒤로는 세션을 확인하지 못한 503으로 오른다. T334부터 SSE는 200이라 세지 않는다. 누르는 사람이 없으면 열어 둔 화면의 액세스 토큰이 만료된 뒤의 갱신 500으로만 올라 늦고 적으므로, `session_check_failed`로 본다), ALB `DesyncMitigationMode_NonCompliant_Request_Count` 증가(T196부터 strictest라 이 수만큼 ALB가 막는다 — 막은 이유는 액세스 로그의 `classification_reason`, T199)
- 로그 이벤트: `database_schema_behind`, `sse_slot_backend_error`, `rate_limit_backend_error`, `sync_broker_publish_failed`,
  `sync_broker_subscribe_failed`(T186부터 발행 실패와 따로 남는다 — 이 Pod가 다른 Pod의 변경 신호·세션 폐기 알림을 받지 못함),
  `sync_broker_listener_failed`(T320부터 — 이 Pod의 열린 연결에 신호나 폐기 알림을 전하는 코드가 예외를 던짐. 나머지 연결에는 전한다),
  `redis_connection_unresponsive`(T189부터 동기화 구독 연결 `sync-subscribe` 포함),
  `redis_credentials_unverified`(T263부터 — 기동할 때 Redis의 인증을 확인하지 못하고 뜸. 이유는 JSON 레코드의 `field_message`), `auth_refresh_reuse_detected`,
  `session_check_failed`(T293부터 — 4초 안에서 다시 물어도 세션을 확인하지 못해 503으로 답함(SSE는 T334부터 200에 재접속 대기). Pod마다 분당 한 줄이고 까닭은 `field_message`와 `stack`에 있다.
  건너뛴 수는 `suppressed`다. 첫 실패의 까닭만 남으므로 장애 중에는 다른 까닭이 가려질 수 있다),
  `sse_capacity_reached`(T399부터 — 이 Pod의 SSE 자리가 다 참. 위 "BFF의 메모리와 SSE 상한"),
  `readiness_check_failed`(T343부터 — 준비 점검이 실패하기 시작했거나 실패하는 중에 새 까닭이 나옴. 까닭은 `code`와 `field_message`에 있다. 한 번만 실패해도 찍히므로 Pod가 트래픽에서 빠졌다는 뜻은 아니다),
  `process_fatal_error`(T194부터 — 로거를 만든 뒤 처리되지 않은 예외·거절로 프로세스가 exit 1로 끝남. 필드는 `origin`·`message`(JSON 레코드에서는
  `field_message`)와 Error일 때 `stack`이고, 오류 객체의 다른 속성은 싣지 않는다. 기동 설정 오류도 이 줄로 끝난다: migrate의
  `loadDatabaseUrl`은 T194부터, `loadAppLogin`은 T253부터, index·revoke의 `loadConfig`와 index의 `loadRuntimeConfig`는 T197부터 로거를 만든 뒤 읽는다)
- RDS 연결 수(`DatabaseConnections`)가 예산의 80% 이상
