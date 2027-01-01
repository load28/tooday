# 침해 대응 런북 (T051 D)

계정 탈취, 시크릿 유출, 취약한 의존성이 의심될 때 운영자가 따라 하는 절차다.
원칙은 세 가지다.

- **값은 남기지 않는다.** 시크릿·비밀번호·토큰·쿠키 원문은 이슈·채팅·로그에 붙이지 않는다.
- **먼저 막고, 그다음 조사한다.** 세션 폐기와 키 회전은 되돌릴 수 있는 수준에서 바로 한다.
- **기록한다.** 시각(UTC+9), 한 조치, 영향 범위를 사고 이슈에 남긴다.

## 1. 시크릿 회전

### 1.1 액세스 토큰 서명 키 (`BFF_JWT_SECRET`)

액세스 토큰은 HS256 JWT이고 수명은 짧다(`BFF_ACCESS_TTL_MS`, 기본 15분).
`BFF_JWT_SECRET_PREVIOUS`는 **검증에만** 쓰인다. 서명은 언제나 현재 키로 한다.

**계획된 회전 (유출 의심 없음)**

[배포 문서의 "JWT 서명 키 회전 (3단계)"](../operations/deployment.md#jwt-서명-키-회전-3단계)를 따른다. 키 만드는 법과 값 규칙도 그 절에 있다.
롤링 배포 중에는 옛 Pod와 새 Pod가 함께 요청을 받는데 옛 Pod는 새 키를 모르므로, 현재 키와 이전 키를 한 번에 바꾸면 옛 Pod가 새 키 토큰을 401로 거부한다. 그래서 새 키를 검증에 먼저 넣는 3단계로 나눈다.

**긴급 회전 (키 유출 의심)**

- `BFF_JWT_SECRET`을 새 키로 바꾸고, `BFF_JWT_SECRET_PREVIOUS`는 **설정하지 않는다**. 유출된 키를 계속 받아 주면 안 된다.
- 재배포하는 순간 모든 액세스 토큰이 401이 된다. 웹과 앱은 리프레시 토큰으로 자동 재발급받는다. 리프레시 토큰은 JWT 키와 무관한 불투명 토큰이라 영향받지 않는다.
- 공격자가 리프레시 토큰까지 가졌을 수 있다면 2.2(전체 세션 폐기)도 함께 한다.

### 1.2 그 밖의 시크릿

| 시크릿 | 회전 방법 | 영향 |
| --- | --- | --- |
| 앱의 DB 계정(`tooday/production/bff`의 `DATABASE_URL`) | 아래 "앱의 DB 계정 회전" | 떠 있는 Pod에는 없음. 유출이면 아래 "앱의 DB 계정이 샜을 때"까지 한다 |
| 표의 소유자(`tooday/production/bff-migrate`의 `DATABASE_URL`) | 아래 "소유자의 비밀번호 회전". 유출이면 "소유자의 비밀번호가 샜을 때" | 회전은 앱에는 없음. Secret을 새로 읽기 전에 배포가 겹치면 마이그레이션 Job이 실패하고 다시 시도한다. |
| `REDIS_URL`의 토큰 | [배포 문서의 "Redis 토큰 회전"](../operations/deployment.md#redis-토큰-회전-t256) | 없음(순서를 지킬 때). 유출이면 4(옛 토큰 거두기)까지 한다 |
| GitHub Actions 시크릿 | 저장소 Settings → Secrets에서 교체 | 다음 워크플로부터 적용 |

**앱의 DB 계정 회전 (T253)**

DB의 비밀번호를 손으로 바꾸지 않는다. Secrets Manager의 값을 바꾸고 마이그레이션 Job을 돌리면 Job이 DB의 계정을 그 값에 맞춘다.

1. `tooday/production/bff`의 `DATABASE_URL`에서 사용자를 지금 쓰지 않는 쪽으로(`tooday_app_1` ↔ `tooday_app_2`), 비밀번호를 새 값으로 바꾼다.
2. `kubectl annotate es -n tooday bff-secrets force-sync=$(date +%s) --overwrite`로 Secret을 새로 읽는다.
3. Argo CD에서 `tooday-production` 앱 전체를 수동으로 동기화한다. 비밀만 바뀌면 자동 동기화가 돌지 않고, 리소스를 골라 동기화하면 Job(훅)이 돌지 않는다. Job의 로그에서 `app_login_ready`의 `user`를 확인한다.
4. `kubectl rollout restart -n tooday deployment/bff`로 Pod가 새 값을 읽게 한다.

- 떠 있는 Pod는 4까지 옛 계정으로 계속 돈다. 2와 3 사이에 새로 뜨는 Pod(HPA, 재시작)는 Job이 끝날 때까지 DB에 붙지 못한다.
- 옛 계정의 비밀번호는 다음 회전까지 살아 있다. AWS의 [번갈아 쓰는 두 사용자 방식](https://docs.aws.amazon.com/secretsmanager/latest/userguide/rotation-strategy.html)도 같다.

**앱의 DB 계정이 샜을 때 (T253)**

비밀번호만 바꾸면 공격자가 남는다. PostgreSQL의 계정은 자기 비밀번호와 자기 설정을 바꿀 수 있어서([ALTER ROLE](https://www.postgresql.org/docs/16/sql-alterrole.html)), 이미 열린 연결 하나로 새 비밀번호를 다시 바꿀 수 있다. 그래서 앱을 다른 계정으로 옮기고 샌 계정을 지운다.

1. 샌 것이 앱이 지금 쓰는 계정이면 위 회전을 하고, `kubectl rollout status -n tooday deployment/bff`가 성공한 뒤 `terminationGracePeriodSeconds`(지금 40초)를 기다린다. 쓰지 않는 계정이면 2만 한다.
2. 샌 계정을 지운다. 아래는 `tooday_app_1`이 샜을 때다. 다음 회전 때 Job이 다시 만든다.
   ```sh
   bun scripts/owner-command.ts drop-app-login tooday_app_1
   ```

- 2를 하기 전에는 샌 비밀번호로 새로 붙을 수 있다. **바로 막아야 하면** 1보다 먼저 `bun scripts/owner-command.ts block-app-login tooday_app_1`을 돌린다. 로그인을 막고 열린 세션을 끝낸다. 앱이 그 계정을 쓰고 있으면 1이 끝날 때까지 앱도 DB에 붙지 못한다.
- `block-app-login`은 급히 막는 것이다. 앱의 비밀이 그 계정을 가리키는 채로 다음 배포의 Job이 돌면 샌 비밀번호 그대로 다시 열린다. 그래서 1에서 다른 계정으로 옮긴다.
- 두 계정이 모두 샜을 수 있으면 쓰지 않는 계정에 2를 먼저 하고 1로 간다. 그대로 옮기면 그 계정에 열려 있던 연결이 남는다.
- `drop-app-login`은 앱의 비밀(`bff-secrets`)이 가리키는 계정이면 거절하고 아무것도 바꾸지 않는다. 지워도 다음 Job이 샌 비밀번호로 다시 만들기 때문이다. 1을 먼저 한다. 떠 있는 Pod가 어느 계정으로 붙어 있는지는 보지 않는다. 비밀만 바꾸고 재시작(회전의 4)을 하기 전에 지우면 떠 있는 Pod의 DB 연결이 끊긴다.
- 명령이 실패하면(종료 코드 1) 로그 `owner_command_failed`의 `field_message`를 본다.
  - `lock timeout`이나 `tuple concurrently updated`면 **로그인이 아직 열려 있다.** 샌 계정의 연결이 막는 것을 방해하는 중이다. 같은 명령을 바로 다시 돌린다.
  - 세션이 남아 있다고 하면 로그인은 막혔고 계정은 남아 있다. 같은 명령을 다시 돌린다.
  - `drop role`이 다른 DB의 것이 있다고 하면 그 DB에도 소유자로 붙어 `drop owned by`를 한 번 한 뒤 다시 돌린다.

**DB에 붙지 못할 때 (T265)**

BFF 로그 `trpc_internal_error`(요청)와 `process_fatal_error`(새로 뜨는 Pod)의 `field_message`, 실패한 명령의 문구로 가른다. `/ready`의 점검이 실패한 까닭은 `readiness_check_failed`(warn, `code`·`field_message`)에 있다(T343). 이미 붙어 있는 자기 연결로 보므로, 한도가 차서 요청이 실패하는 동안에도 200일 수 있다(T335).

**`/ready`만 503이고 요청은 멀쩡한 Pod도 있다(T335).** 점검의 연결을 새로 붙이지 못한 Pod다. 막 뜬 Pod와 켜진 지 30분이 넘은 Pod에서 생긴다. 그 Pod의 `readiness_check_failed`에서 아래 표의 문구를 찾고, 한도면 아래 순서를 따른다. 이 줄은 되풀이되지 않으므로 503이 시작된 때로 거슬러 찾는다. **이 줄은 왜 실패하기 시작했는지만 알려 준다.** 뒤에 `readiness_check_recovered`가 없으면 아직 실패하는 중이지만, 까닭이 그대로라는 뜻은 아니다. 표의 문구는 코드(`53300`)가 모두 같아 먼저 나온 것만 남고, 앞에 나온 까닭으로 돌아가도 새 줄이 없다. 지금의 까닭은 DB 서버의 로그로 본다.

| 문구 | 뜻 | 할 일 |
| --- | --- | --- |
| `too many connections for role "tooday_app_1"` | 그 계정이 한도(150)를 다 썼다. 소유자는 붙는다 | **계정을 막기 전에** 아래 순서로 우리 Pod가 쓴 것인지 가른다. 곧 풀릴 일에 앱이 쓰는 계정을 막으면 앱이 모두 멈춘다 |
| `sorry, too many clients already`, `remaining connection slots are reserved …` | 서버의 자리가 다 찼다. **앱 계정을 막아도 풀리지 않을 수 있다** | 소유자 명령을 다시 돌려 본다. 계속 안 되면 아래 "가"로 DB로 가는 길을 막고 "나"로 재부팅한 뒤, 연결을 열던 Pod나 노드를 찾아 없애고 apply로 길을 연다. 그동안 앱도 멈춘다 |

계정의 한도에 닿았을 때의 순서다. Pod 하나는 연결을 11개(요청 풀 10과 준비 점검 1, T335)까지만 열어, 열셋까지는 150개를 채울 수 없다.

1. Pod를 센다. 끝나 가는 것도 나온다. **수에 상관없이 2분 기다린다.** 끝나 가는 Pod와 갑자기 사라진 노드의 연결은 그 안에 끊긴다.
   ```sh
   kubectl get pods -n tooday -l app.kubernetes.io/name=bff --field-selector=status.phase=Running -o wide
   kubectl get nodes
   ```
2. 다시 세되, `NotReady`인 노드의 Pod는 뺀다. 연결은 이미 끊겼는데 목록에는 오래 남을 수 있다.
   - **열셋 이하인데 같은 문구가 계속 찍히면 샌 것으로 본다.** `/ready`만 503인 Pod라면 BFF의 로그로는 알 수 없으므로, DB 서버의 로그에 그 계정의 한도 문구가 지금도 찍히는지 본다. 샌 것이면 위 "앱의 DB 계정이 샜을 때"를 한다. 앱이 쓰는 계정이면 `block-app-login`부터 한다.
   - 열넷 이상이면 이어지는 배포나 노드 비우기를 끝내거나 멈추고 1부터 다시 한다.

- 한도는 로그인을 마친 연결만 센다. 로그인하지 않고 연결만 열어 둔 것은 비밀번호 없이도 할 수 있고, 서버가 1분 뒤 끊어도 다시 열 수 있다.
- 실제 RDS에서는 확인하지 못했다.

**소유자의 비밀번호 회전 (T258)**

`tooday/production/bff-migrate`나 RDS를 손으로 바꾸지 않는다. 번호를 올리면 Terraform이 새 비밀번호를 만들어 `tooday/production/db-owner`, RDS, `bff-migrate`에 쓴다.

1. `deploy/terraform/variables.tf`의 `db_owner_password_version` 기본값을 하나 올려 커밋하고 apply한다. apply가 실패하면 번호를 하나 더 올려 다시 한다. apply하기 전에 언제나 계획을 본다.
   - `aws_secretsmanager_secret_version.bff`가 있으면 멈춘다. 앱의 네 값이 바뀐다는 뜻이다.
   - **`aws_secretsmanager_secret_version.bff_migrate`가 있는데 `aws_db_instance.postgres`가 없으면 apply하지 않는다. 번호를 하나 더 올려 다시 계획한다.** 앞의 apply가 실패한 뒤에 나오는 모양이다.
2. Secret을 새로 읽는다. `refreshTime`(UTC)이 방금 시각으로 바뀔 때까지 다시 본다.
   ```sh
   kubectl annotate es -n tooday bff-migrate-secrets force-sync=$(date +%s) --overwrite
   kubectl get es -n tooday bff-migrate-secrets -o jsonpath='{.status.refreshTime}'
   ```
3. **새 비밀번호로 RDS에 붙는지 확인한다.** 종료 코드가 0이어야 끝난 것이다. 없는 사용자의 감사 기록을 찾는 명령이라 찍히는 기록은 없고, 조회했다는 로그(`audit_events_read_by_operator`)만 남는다.
   ```sh
   bun scripts/owner-command.ts audit-events 00000000-0000-0000-0000-000000000000; echo $?
   ```
   `password authentication failed`와 1이면 1~2분 뒤 2부터 다시 한다. RDS는 새 비밀번호를 [비동기로 적용하고](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ModifyInstance.Settings.html), Secrets Manager도 바뀐 값이 늦게 보일 수 있다. 그래도 1이면 번호를 하나 더 올려 1부터 한다.

- **1의 두 번째 규칙은 회전이 아닌 apply에서도 지킨다.** RDS를 바꾸다 실패해도 aws 공급자(6.75.0)가 새 번호를 상태에 적는다. 그대로 다시 apply하면 `bff-migrate`에만 새 값이 쓰이고, 성공으로 끝나는데 비밀번호가 어긋난다. 가짜 AWS에서 쟀다([T258](../tasks/T258-owner-password-out-of-terraform-state.md)). T258을 되돌린 코드에서는 반대다([배포 문서](../operations/deployment.md)의 "T258을 되돌리면").
- **1의 apply가 성공하기 전에는 3이 통과해도 회전된 것이 아니다.** RDS와 비밀이 모두 옛 값일 수 있다.
- 어긋나 있어도 앱은 그대로 돈다. 다음 배포의 마이그레이션 Job이 인증에 실패해 배포가 멈춘다.
- 실제 RDS에서는 확인하지 못했다.

**소유자의 비밀번호가 샜을 때 (T258)**

회전만으로는 막히지 않는다. 이미 열린 연결은 남고, 그 연결로 새 비밀번호를 다시 바꿀 수 있다. 재부팅하는 동안 앱도 DB에 붙지 못한다.

1. 위 "소유자의 비밀번호 회전"을 3까지 한다. 확인: 3이 0으로 끝난다.
2. RDS를 재부팅해 열린 연결을 모두 끊는다. 확인: 두 번째 명령이 끝난다.
   ```sh
   aws rds reboot-db-instance --db-instance-identifier tooday-production
   aws rds wait db-instance-available --db-instance-identifier tooday-production
   ```
3. 새 비밀번호로 다시 붙어 본다(회전의 3). 확인: 0으로 끝난다. 샌 비밀번호와 열려 있던 연결은 여기서 막힌다.

1이나 3이 되풀이해 실패하면 공격자가 비밀번호를 다시 바꾸고 있는 것으로 본다. 번호만 더 올리지 않고 아래로 간다.

**샌 비밀번호로 버티는 공격자를 끊을 때 (T258)**

DB로 가는 길을 막은 채 비밀번호를 바꾼다. **가부터 라의 apply가 끝날 때까지 앱도 DB에 붙지 못한다.**

- **가.** 인바운드 규칙을 뺀다. 확인: 마지막 명령이 `[]`를 찍는다.
  ```sh
  SG=$(aws ec2 describe-security-groups --filters Name=group-name,Values=tooday-production-postgres --query 'SecurityGroups[0].GroupId' --output text)
  aws ec2 revoke-security-group-ingress --group-id $SG --ip-permissions "$(aws ec2 describe-security-groups --group-ids $SG --query 'SecurityGroups[0].IpPermissions' --output json)"
  aws ec2 describe-security-groups --group-ids $SG --query 'SecurityGroups[0].IpPermissions' --output json
  ```
- **나.** RDS를 재부팅해 남은 연결을 끊는다. 확인: 두 번째 명령이 끝난다.
  ```sh
  aws rds reboot-db-instance --db-instance-identifier tooday-production
  aws rds wait db-instance-available --db-instance-identifier tooday-production
  ```
- **다.** 버릴 비밀번호를 넣는다. 확인: 두 번째 명령에 방금 시각(UTC)의 `Reset master credentials`가 나온다.
  ```sh
  aws rds modify-db-instance --db-instance-identifier tooday-production --master-user-password "$(openssl rand -hex 16)" --query DBInstance.DBInstanceStatus
  aws rds describe-events --source-type db-instance --source-identifier tooday-production --duration 10 --query 'Events[].[Date,Message]' --output text
  ```
- **라.** `db_owner_password_version`을 하나 올려 apply한다. 뺀 인바운드 규칙도 이때 돌아온다. 확인: 계획에 `aws_security_group.postgres`, `aws_db_instance.postgres`, `bff_migrate`가 모두 있고 apply가 성공한다.
- **마.** 회전의 2와 3을 하고, "샜을 때"의 2와 3을 한다. 확인: 붙어 보는 명령이 두 번 모두 0으로 끝난다.

두 절차가 이 순서인 이유와 한계다.

- **재부팅 전에도 붙어 본다.** RDS는 비밀번호를 비동기로 바꾼다. 바뀌기 전에 재부팅하면 공격자가 샌 비밀번호로 다시 붙고, 그 연결이 남은 채 마지막 확인이 통과한다.
- **인바운드 규칙만 빼면 열린 연결은 남는다.** "When you change a security group rule, its tracked connections are not immediately interrupted."([EC2 문서](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/security-group-connection-tracking.html)) 그래서 재부팅한다. RDS 재부팅은 데이터베이스 서비스를 멈췄다가 켠다([RDS 문서](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_RebootInstance.html)).
- **버릴 비밀번호를 건너뛰지 않는다.** apply는 RDS가 기대는 인바운드 규칙을 먼저 되돌리고 비밀번호를 나중에 바꾼다. 그 사이 공격자가 아는 비밀번호로 다시 붙는다.
- **끝까지 해도 공격자가 미리 만든 다른 로그인 계정, 권한, 함수는 남는다.** 지금 있는 명령으로는 찾지도 지우지도 못한다. 샌 비밀번호를 누가 쓴 흔적이 있으면 사고를 닫지 않는다.
- 순서는 로컬 PostgreSQL 16에서, 비밀번호를 되풀이해 바꾸는 공격자를 두고 쟀다([T258](../tasks/T258-owner-password-out-of-terraform-state.md)). AWS 명령은 문서로만 확인했고 실제 RDS에서는 돌리지 않았다.

**소유자 운영 명령 (T257)**

표의 소유자 계정이 필요한 일은 저장소의 `scripts/owner-command.ts`로만 한다. DB에 직접 붙어 SQL을 치지 않는다. 역할 `tooday_app`을 샌 계정으로 잘못 적으면 앱의 권한이 모두 사라진다.

| 명령 | 하는 일 |
| --- | --- |
| `bun scripts/owner-command.ts audit-events <USER_ID>` | 한 사용자의 감사 기록을 시간순으로 찍는다(4절) |
| `bun scripts/owner-command.ts block-app-login tooday_app_1` | 로그인을 막고 열린 세션을 끝낸다. 대상은 `tooday_app_1`이나 `tooday_app_2`다 |
| `bun scripts/owner-command.ts drop-app-login tooday_app_1` | 막고, 세션을 끝내고, 그 계정의 것과 계정을 지운다. 대상은 위와 같다 |

- `kubectl`이 지금 가리키는 클러스터에서 돈다. 먼저 `kubectl config current-context`로 운영 클러스터인지 본다.
- 지금 배포된 BFF 이미지로 한 번짜리 Job(`deploy/k8s/operations/owner-command-job.yaml`)을 만들고, 끝나면 로그를 보여 준다. 성공하면 0, 명령이나 `kubectl`이 실패하면 1로 끝난다. Job은 5분 안에 끝나고 다시 돌지 않으며, 한 시간 뒤 지워진다.
- 정해 둔 셋이 아니면 DB에 붙지 않고 `owner_command_usage`를 남긴다.
- **1로 끝났는데 로그가 없으면** Pod가 5분 안에 뜨지 못해 지워졌거나, 명령은 됐는데 로그를 읽지 못한 것이다. 처음에 찍힌 Job 이름으로 `kubectl describe -n tooday <Job 이름>`에서 조건과 이벤트를 보고, `kubectl logs -n tooday <Job 이름>`을 다시 부른다. 세 명령 모두 다시 돌려도 된다. 이미 지운 계정이면 `role … does not exist`로 끝난다.
- **배포된 이미지가 T257 전이면**(되돌린 배포) Job이 `Module not found`로 끝나고 DB는 그대로다. T257이 든 이미지를 배포한 뒤 돌린다. 기다릴 수 없으면 소유자의 비밀(`tooday/production/bff-migrate`)로 운영 DB에 직접 붙어 아래 순서대로 한다. 이름은 `tooday_app_1`이나 `tooday_app_2`만 쓴다.
  ```sql
  set lock_timeout = '3s';
  grant tooday_app_1 to current_user;
  do $$ begin
    perform pg_terminate_backend(pid) from pg_stat_activity where usename = 'tooday_app_1';
    alter role tooday_app_1 nologin;
  end $$; -- 오류가 나면 로그인이 아직 열려 있다. 성공할 때까지 이 블록을 다시 돌린다
  select pg_terminate_backend(pid, 5000) from pg_stat_activity where usename = 'tooday_app_1';
  select pid from pg_stat_activity where usename = 'tooday_app_1'; -- 0줄이어야 다음으로 간다
  drop owned by tooday_app_1;
  drop role tooday_app_1;
  ```

시크릿이 git 히스토리에 커밋된 것이 확인되면 **즉시 회전**한다. 히스토리를 고쳐 쓰는 것은 회전의 대신이 아니다.
CI의 gitleaks(`secrets.yml`)가 모든 push와 PR에서 그 커밋까지의 이력을, 매주 월요일에는 모든 브랜치와 태그를 검사한다(T242).
머지 커밋에서만 들어온 줄(충돌을 풀며 넣은 값)과 git이 바이너리로 보는 파일에 더해진 줄도 본다(T251). gitleaks가 이름이나 폴더로 건너뛰는 파일(`.png`, `.svg`, `yarn.lock`, `node_modules/` 등)과 압축 파일 안은 보지 않는다.
커밋과 주석 달린 태그의 메시지, 작성자의 이름과 메일도 본다(T252). 태그는 주간 검사가 본다. 브랜치와 태그의 이름, PR의 제목과 본문, 댓글은 보지 않는다.
메시지에서 나온 값도 이미 공개된 것이므로 회전이 먼저다. 값이 든 커밋은 이력에 남아, 회전한 뒤에도 그 커밋이 이력에 있는 모든 push와 PR의 검사가 계속 실패한다. 회전을 마친 값이거나 오탐이면 출력의 `Fingerprint`를 `.gitleaksignore`에 그대로 적는다. 회전하기 전에는 적지 않는다.
메시지의 지문(`<커밋 해시>:<규칙>:<줄>`)은 그 커밋에만 통한다. squash로 새 커밋이 되면 새 지문을 적는다.
`다 읽지 않았다`로 실패하면 비밀값이 나온 것이 아니라 검사가 끝나지 않은 것이다. 회전하지 않고 원인을 찾아 검사를 끝낸다. gitleaks 버전을 올린 PR이면 단계가 찾는 로그 문구(`scanned ~N bytes`)가 바뀌었는지부터 본다.
부모가 셋 이상인 머지 커밋은 git이 그 줄을 보여 주지 않아, 이력에 있으면 비밀값이 없어도 실패한다. 부모가 둘인 머지로 나눠 브랜치를 다시 만든다.
push해도 이 검사가 돌지 않는 경우가 있다(`[skip ci]` 같은 표시가 든 커밋, `GITHUB_TOKEN`으로 한 push, `secrets.yml`이 없는 옛 브랜치). 그 뒤에 검사가 도는 push나 PR이 없으면 주간 검사에서야 걸린다.
검사는 값이 이미 올라간 뒤에 돈다. 저장소가 공개이므로 비밀값이 나온 빨간 검사는 이미 새어 나간 것으로 보고 회전한다.

## 2. 세션 폐기

세션 = 리프레시 토큰 계열(`sessionId`)이다. 사용자를 확인하는 요청마다 액세스 토큰의 세션 생존 여부(`isSessionLive`)를 확인하므로, 세션을 폐기하면 그 세션의 액세스 토큰도 **즉시** 401이 된다.
비밀번호 변경은 새 비밀번호 해시와 `users.sessions_valid_after`(초 단위)를 한 UPDATE 문으로 함께 바꾼 뒤 그 사용자의 세션을 모두 폐기한다(T238). 모든 기기 로그아웃·계정 삭제와 2.1의 운영자 도구는 같은 함수(`endUserSessions`)로 `users.sessions_valid_after`를 초 단위로 갱신한 뒤 폐기한다. 저장소에서 놓친 세션(Redis 인덱스 공백 등)도 이 시각으로 거부한다.

비밀번호 변경·모든 기기 로그아웃·계정 삭제는 `revoked` 메시지를 Redis pub/sub 채널 `sync`로 발행해, **모든 인스턴스**의 그 사용자 SSE(`/sync/events`) 연결을 즉시 끊는다(T052 A). 세션을 폐기한 뒤에 끊는다. 폐기가 실패하면 4초 안에서 다시 하고, 끝내 실패해도 무효화 시각이 저장됐으면 끊는다(T350). 이때 Redis가 여전히 답하지 않으면 요청을 받은 인스턴스의 연결만 바로 끊긴다.

> 주의: 아래 운영자 폐기(2.1의 운영자 도구, 2.2의 전체 폐기)는 이 브로드캐스트를 거치지 않는다. 이미 열린 SSE는 다음 핑(25초 간격)의 세션 확인에서 닫힌다. Redis pub/sub이 끊겨 있던 동안 발행된 폐기 알림도 마찬가지다.

### 2.1 사용자 단위

- **사용자 본인이 하는 경우**
  - 설정 → 보안 → "모든 기기에서 로그아웃" (`auth.logoutAll`)
  - 또는 "비밀번호 변경" (`auth.changePassword`). 이 경우 이 기기는 새 세션으로 유지되고, 다른 기기는 모두 끊긴다.
- **운영자가 하는 경우** (계정 탈취 신고 등): BFF 이미지에 든 운영자 도구를 쓴다. `<USER_ID>`는 users.id(UUID)다.
  ```sh
  kubectl exec -n tooday deploy/bff -- bun run revoke-sessions <USER_ID>
  ```
  - 앱과 같은 설정(`DATABASE_URL`, `REDIS_URL`)으로 같은 저장소를 고르고, 앱과 같은 함수(`endUserSessions`)로 지운다. 세션 잠금·Redis 스크립트·사용자 인덱스 처리도 앱의 `revokeAllForUser` 그대로다.
  - 성공하면 보안 이벤트 `auth_sessions_revoked_by_operator`를 남기고 0으로 끝난다. 인자가 UUID 하나나 `--all-users`(2.2) 하나가 아니거나 그 사용자가 없으면 아무것도 바꾸지 않고 1로 끝난다.
  - 이 명령은 `<USER_ID>`의 대소문자를 가리지 않는다. 성공 로그의 `userId`에는 저장된 id(소문자)가 남는다(T250). 4절의 로그 조회에는 소문자로 넣는다.
  - T250 전 이미지로 도는 Pod(배포 중에 남은 옛 Pod, 되돌린 배포)에서는 소문자로 넣는다. 대문자로 넣으면 0으로 끝나지만 Redis의 세션이 남는다. 캐시 TTL(최대 30초) 안에 리프레시한 세션은 새 액세스 토큰이 만료될 때까지(기본 15분) 더 쓸 수 있다.
  - 도중에 실패하면(DB·Redis 연결 등) `revoke_user_sessions_failed`를 남기고 1로 끝난다. 이때 `sessions_valid_after`는 이미 찍혔을 수 있다. 같은 명령을 다시 실행한다.
  - cutoff 캐시 쓰기만 실패하면 명령은 0으로 끝나고 `session_cutoff_cache_write_failed`(error)를 남긴다. 이때 다른 Pod는 캐시 TTL(최대 30초) 동안 옛 cutoff를 볼 수 있다.
- 끊은 뒤 사용자에게 비밀번호 변경을 안내한다. 비밀번호 재설정 메일은 아직 없다(T051 후속).

### 2.2 전체 (모든 사용자)

리프레시 토큰 저장소 유출, 서명 키와 리프레시 토큰이 동시에 유출된 경우 등에 쓴다.

```sh
kubectl exec -n tooday deploy/bff -- bun run revoke-sessions --all-users
```

- 2.1과 같은 도구다. 앱과 같은 설정으로 같은 저장소를 고르고, 저장소의 `revokeAll`로 지운다.
  - **PostgreSQL:** `refresh_tokens`를 `TRUNCATE`한다. 진행 중인 회전 트랜잭션이 끝나기를 기다린 뒤 그 새 토큰까지 지운다.
  - **Redis:** `session:*`, `refresh:*`, `user-sessions:*`, `session-child:*` 순서로 `SCAN` + `UNLINK`한다. 세션 키가 먼저 지워지므로 그 단계에서 옛 세션이 모두 끝난다. 레이트 리밋·cutoff 캐시·SSE 키는 남는다.
- 성공하면 보안 이벤트 `auth_all_sessions_revoked_by_operator`를 남기고 0으로 끝난다. 명령이 도는 동안 새로 로그인한 세션은 남을 수 있다. `sessions_valid_after`는 바꾸지 않는다.
- 도중에 실패하면(DB·Redis 연결 등) `revoke_all_sessions_failed`를 남기고 1로 끝난다. 같은 명령을 다시 실행한다.
- 모든 사용자가 다시 로그인해야 한다. 액세스 토큰도 세션 확인으로 바로 401이 된다.

## 3. 의존성 긴급 패치

1. **확인.** `bun audit --prod --audit-level=moderate`(CI `security.yml`의 주간 감시 기준. PR·main 푸시는 high 이상만 실패한다)로 영향 패키지와 경로를 본다. Dependabot 알림도 함께 본다.
2. **패치.**
   - 직접 의존성: `package.json` 범위를 고정 버전으로 올린 뒤 `bun install`.
   - 전이 의존성: 루트 `package.json`의 `overrides`에 패치 버전을 지정한 뒤 `bun install`. 이렇게 하면 `bun.lock` 변경이 가장 작다. `bun.lock`을 손으로 고치지 않는다.
   - 루트 `bunfig.toml`의 `minimumReleaseAge`(259200초, 3일)는 공개된 지 3일이 안 된 버전을 받지 않는다. 버전을 정확히 적어도 막힌다. 패치 버전이 3일 안에 나왔으면 그 설치만 `--minimum-release-age 0`을 붙여 받는다(`bun install --minimum-release-age 0`, `bun update <패키지> --minimum-release-age 0`). Dependabot은 `bunfig.toml`을 읽지 않아 Dependabot PR은 이 제한을 받지 않는다.
   - CI와 같은 bun 버전(루트 `package.json`의 `packageManager`)을 쓴다.
3. **검증.** `bun run lint && bun run lint:deps && bun run typecheck && bun run test && bun run build`, 그리고 audit을 다시 돌려 0건인지 확인한다.
4. **배포.** 일반 리뷰를 거치되, 긴급하면 리뷰어 1명이 승인한 뒤 바로 배포한다.
5. **사후.** 악용 가능성이 있었다면 4절로 로그를 확인하고, 필요하면 1·2절의 회전·폐기를 한다.

## 4. 로그에서 이벤트 찾기

- 보안 이벤트는 `category: "security"` 필드가 붙은 warn 레벨 구조화 로그다. 프로덕션은 JSON(`BFF_LOG_FORMAT=json`)이다.
- 이벤트 이름이 곧 `message`다.
- **운영 로그의 위치**: CloudWatch Logs의 로그 그룹 하나에 120일 동안 있다. 그룹 이름은 `deploy/terraform`에서 `terraform output -raw container_log_group`이 알려 준다. BFF의 스트림 이름은 `tooday.<Pod 이름>.bff`이다. Pod 이름이 `bff-migrate-`로 시작하는 스트림은 마이그레이션이다.
  무엇이 모이고 무엇이 빠지는지는 [배포 문서의 "컨테이너 로그"](../operations/deployment.md#컨테이너-로그-t239)에 있다.
- **로컬 kind의 로그**: 모으지 않는다. `kubectl logs -n tooday -l app.kubernetes.io/name=bff --tail=-1 > bff.log`로 파일을 만들어 아래 `jq` 예를 쓴다.
- **운영자 도구의 기록은 로그 그룹에 없다.** 2.1·2.2의 `kubectl exec` 명령이 찍는 줄(`auth_sessions_revoked_by_operator`, `auth_all_sessions_revoked_by_operator`와 실패 로그)은 실행한 터미널에만 나온다. 실행한 사람이 그 출력을 사고 이슈에 남긴다. 2.1이 세션 무효화 시각을 바꾼 사실은 `audit_events`에도 남고, 2.2는 터미널에만 나온다.
- **소유자 운영 명령(1.2)의 기록은 로그 그룹에 있다.** Job으로 돌기 때문이다. 스트림 이름은 `tooday.<Pod 이름>.owner-command`이고 Pod 이름은 `bff-owner-command-`로 시작한다. `audit-events`로 찍은 감사 기록의 사본도 여기에 120일 남는다.
  이 로그에는 누가 돌렸는지 없다. 쿠버네티스 감사 로그(로그 그룹 `/aws/eks/tooday-production/cluster`)에서 찾는다. EKS 모듈의 기본값이 이 로그를 켜고 90일 보관한다. **실제 EKS에서는 확인하지 못했다.** 처음 쓸 때 아래 조회로 이름이 나오는지 본다.

| 이벤트 | 의미 | 주요 필드 |
| --- | --- | --- |
| `auth_login_failed` | 로그인 실패 | `ip`, `emailHash`, `requestId` |
| `auth_login_succeeded` | 로그인 성공. T280부터는 답을 잃은 가입을 가입 키로 이어 간 것도 이 이름이다. 그때는 같은 `requestId`의 요청 로그에서 경로가 `auth.signup`으로 끝난다 | `ip`, `userId` |
| `auth_signup` | 가입해 계정이 생겼다. 이어 간 가입(T280)에는 다시 나오지 않는다 | `ip`, `userId` |
| `auth_refresh_reuse_detected` | 회전된 리프레시 토큰 재사용 = 탈취 신호. 해당 세션 계열은 자동 폐기된다. 회전하고 20초 안에 다시 온 것은 재사용으로 보지 않고 409로 답하며, 20초가 지나 다시 오면 나온다(T327). T267부터 웹은 답이 끊긴 갱신을 갱신 키로 이어 가므로 그 때문에는 나오지 않는다. 갱신 키를 보내지 않는 클라이언트(T267 전에 열어 둔 화면 포함)와 `localStorage`를 못 쓰는 창을 닫거나 새로 고친 경우, T267 전이나 T329 전의 이미지가 섞인 배포 중에는 탈취가 아니어도 나올 수 있다. 토큰 저장소가 장애 복구나 백업 복원으로 조금 앞의 상태로 돌아가면, 그 사이 갱신한 사용자의 토큰이 저장소에 없어 역시 나올 수 있다(T329) | `ip`, `userId` |
| `rate_limited` | 레이트 리밋 초과(429). SSE 동시 연결 상한(`rule: sseConnections`)은 429 대신 200 스트림에 변경 신호 한 번과 30~55초의 재접속 대기(`retry`)를 담아 답한다(T405). `rule: trpcAnon`에 `userId`가 있으면 로그아웃이고, 그 값은 토큰의 서명과 만료만 본 것이라 이미 폐기된 세션의 토큰일 수 있다(T307) | `ip`, `rule`, `userId` |
| `auth_password_changed` | 비밀번호 변경(다른 기기 세션 전부 폐기됨) | `userId`, `requestId` |
| `auth_logout_all` | 모든 기기에서 로그아웃 | `userId`, `requestId` |
| `auth_sessions_revoked_by_operator` | 운영자 도구(2.1)로 한 사용자의 세션을 모두 폐기 | `userId` |
| `auth_all_sessions_revoked_by_operator` | 운영자 도구(2.2)로 모든 사용자의 세션을 폐기 | — |
| `auth_account_deleted` | 계정 삭제(하드 삭제). 삭제 후에도 `userId`만 남는다 | `userId`, `requestId` |
| `audit_events_read_by_operator` | 소유자 운영 명령(1.2)으로 한 사용자의 감사 기록을 읽음. `count`는 읽은 행 수다 | `userId`, `count` |
| `app_login_blocked_by_operator` | 소유자 운영 명령(1.2)으로 앱의 DB 계정을 막음. `endedSessions`는 명령을 시작할 때 열려 있던 세션 수다. 명령이 끝나면 모두 끊겨 있다 | `user`, `endedSessions` |
| `app_login_dropped_by_operator` | 소유자 운영 명령(1.2)으로 앱의 DB 계정을 지움 | `user`, `endedSessions` |
| `forbidden_origin` | 허용되지 않은 Origin의 변경 요청(403). IP는 남지 않는다 | `origin`, `method`, `path`, `requestId` |

운영 로그(보안 이벤트 아님) 중 다중 인스턴스 동작(T052 A)과 관련된 것:

| 로그 | 의미 |
| --- | --- |
| `sync_broker_subscribe_failed` / `sync_broker_publish_failed` (warn, 이름마다 1분 1회) | Redis pub/sub 장애. 구독 실패는 다른 인스턴스의 변경 신호·폐기 알림을 이 인스턴스가 받지 못한다는 뜻, 발행 실패는 이 인스턴스의 신호·폐기 알림이 다른 인스턴스로 가지 않는다는 뜻. 같은 탭의 새 연결에 자리를 넘긴 앞 연결을 닫으라는 알림(T382)도 이 채널로 간다. 같은 인스턴스 안의 전달은 계속 동작 |
| `sync_broker_listener_failed` (warn, 1분 1회, T320) | 이 인스턴스의 리스너가 변경 신호나 폐기 알림을 받다가 예외를 던짐. 나머지 리스너에는 전했다. Redis 장애와는 관계없고 `REDIS_URL`이 없어도 남는다. 폐기 알림이었다면 그 연결은 바로 끊기지 않았을 수 있고, 다음 핑의 세션 확인이 닫는다(T172) |
| `sync_broker_resubscribed` (info) | 구독 연결 복구 — 로컬 SSE 구독자마다 따라잡기 신호 1회를 0~5초 안의 무작위 시점에 보낸다. 기동 때 구독에 실패했다가 뒤늦게 걸린 때도 같다(T272). 처음부터 구독이 걸린 기동에는 남지 않는다 |
| `redis_connection_unresponsive` (warn, 연결마다 상태가 바뀔 때 1번, `connection`·`message`) | 명령 연결(`session-cutoff`·`refresh-tokens`·`rate-limit`·`sse-slots`·`sync-publish`·`revoke-sessions`)이나 동기화 구독 연결(`sync-subscribe` — 다시 붙으면 구독을 다시 걸고 `sync_broker_resubscribed`가 따른다, T189)이 5초 안에 PING에 답하지 않거나 오류로 답함(예: BUSY — 반쯤 열린 연결, PING 뒤 5초 넘게 이어지는 긴 명령, `busy-reply-threshold`를 넘긴 Lua의 BUSY, T184), 또는 끊긴 연결이 5초 안에 다시 붙지 못함(예: Redis 정지, 재시작 직후 데이터를 읽는 동안 — `message`는 connect timeout, T190) — 응답하지 않던 연결은 아직 열려 있으면 닫고 바로 새로 붙는다(PING을 기다리는 사이 이미 끊겼거나 다른 연결로 바뀌었으면 닫지 않고 진행 중인 재연결·다음 점검에 맡긴다, T192). 그동안 명령 연결의 명령은 1초 상한 오류 |
| `redis_connection_recovered` (info, `connection`) | 그 연결이 다시 PING에 답함(끊겼던 연결도 다시 붙은 뒤 PING 답까지 확인해 남긴다 — BUSY가 끝나기 전에는 남지 않는다, T190). 구독 연결(`sync-subscribe`)에서는 구독 복구를 뜻하지 않는다 — 그것은 `sync_broker_resubscribed`로 본다 |

`sync_broker_*` 경고(발행 실패·구독 실패·리스너 실패)의 `suppressed`는 같은 이름이 지난 줄 뒤 건너뛴 횟수다. T186 전에는 세 이름(발행·구독·점검 실패)이
1분 창 하나를 같이 써서, Redis가 멈추면 먼저 난 이름만 보였다(보통 발행 실패에 구독 실패가 가려졌다). 점검 실패(`sync_broker_heartbeat_failed`)는
T189부터 `redis_connection_unresponsive`(`connection: sync-subscribe`)로 남는다.

감사 기록을 지우는 작업의 로그(T248):

| 로그 | 의미 |
| --- | --- |
| `audit_events_pruned` (info, `deleted`) | 보존 기간이 지난 감사 기록을 모두 지웠다. `deleted`는 지운 행 수이고, 지울 것이 없었으면 0이다. 아래 "감사 기록 정리 경보"가 이 줄을 센다. T259 전 이미지는 지운 것이 있을 때만 찍는다 |
| `audit_events_prune_unfinished` (info, `deleted`) | 한 번에 지울 수 있는 만큼(5,000행씩 100번) 지웠고 남은 행이 있을 수 있다. 다음 번에 이어서 지운다. 경보는 이 줄을 끝난 것으로 세지 않는다(T259) |
| `audit_events_prune_failed` (error, `message`) | 지우다 실패했다. 앱이 꺼지며 멈췄으면 `field_message`가 `job stopped before it finished`다(T288). 하루 뒤나 다음에 앱이 켜질 때 다시 한다. 앞 배치에서 이미 지운 행은 되돌아오지 않는다. 이 줄이 이어지면 기록이 보존 기간보다 오래 남고, 사흘이 지나면 아래 "감사 기록 정리 경보"가 울린다 |

만료된 리프레시 토큰과 오래된 삭제 표식을 지우는 작업의 로그. 두 `_unfinished`는 T278부터 나온다. 그 전 이미지는 한 번에 지울 수 있는 만큼 지웠을 때도 `refresh_tokens_swept`, `tombstones_pruned`를 찍는다. 이 줄들을 세는 경보는 없다:

| 로그 | 의미 |
| --- | --- |
| `refresh_tokens_swept` (info, `deleted`) | 만료된 리프레시 토큰을 지울 수 있는 만큼 모두 지웠다. 그 순간 다른 트랜잭션이 잡은 토큰은 건너뛰고 다음 번에 지운다. 지운 것이 없으면 줄이 없다. 토큰을 PostgreSQL에 둘 때(Redis가 없을 때)만 켜질 때와 한 시간마다 돈다 |
| `refresh_token_sweep_unfinished` (info, `deleted`) | 한 번에 지울 수 있는 만큼(5,000행씩 100번) 지웠고 남은 토큰이 있을 수 있다. 다음 번에 이어서 지운다 |
| `refresh_token_sweep_failed` (error, `message`) | 지우다 실패했다. 앱이 꺼지며 멈췄을 때의 `field_message`는 감사 기록과 같다. 한 시간 뒤나 다음에 앱이 켜질 때 다시 한다. 앞 배치에서 이미 지운 행은 되돌아오지 않는다 |
| `tombstones_pruned` (info, `tasks`·`projects`) | 삭제한 지 30일이 지난 업무와 프로젝트의 삭제 표식을 지울 수 있는 만큼 모두 지웠다. 지운 것이 없으면 줄이 없다. 켜질 때와 여섯 시간마다 돈다 |
| `tombstone_prune_unfinished` (info, `tasks`·`projects`) | 업무나 프로젝트가 100번 내내 5,000행씩 찼다. 남은 삭제 표식이 있을 수 있고, 다음 번에 이어서 지운다 |
| `tombstone_prune_failed` (error, `message`) | 지우다 실패했다. 앱이 꺼지며 멈췄을 때의 `field_message`는 감사 기록과 같다. 여섯 시간 뒤나 다음에 앱이 켜질 때 다시 한다. 앞 배치에서 이미 지운 행은 되돌아오지 않는다 |

웹이 화면을 준비하다 실패했을 때의 로그(T243). BFF 스트림이 아니라 웹 스트림(`tooday.<Pod 이름>.web`)에 있다:

| 로그 | 의미 |
| --- | --- |
| `ssr_route_failed` (error) | 웹이 화면을 준비하다 실패해 오류 화면(HTML 500)을 냈다. `routeId`는 요청한 화면, `failedRouteId`는 실패한 라우트다. 둘 다 `/_app/tasks/$taskId` 같은 틀이라 주소의 값이 없다. `field_message`와 `stack`은 오류의 문구와 스택이다. BFF가 답한 실패면 `httpStatus`와 `requestId`가 있어, 같은 `requestId`로 BFF 로그를 찾는다. BFF에 연결하지 못했으면 둘 다 없고 `causes`에 원인의 이름과 코드가 있다(예: `TypeError ← Error(ECONNREFUSED)`). `causes`가 `TimeoutError`면 BFF가 웹의 요청 상한(`BFF_REQUEST_TIMEOUT_MS`) 안에 답을 끝내지 않은 것이다. BFF의 답이 JSON이 아니어도 둘은 없고 `causes`만 있다. 셋 다 없으면 웹 코드에서 난 오류이거나 BFF가 200으로 답했지만 모양이 다른 것이다. 이때는 `field_message`와 `stack`으로 찾는다 |

**운영에서 BFF가 멈추거나 죽은 것은 이 줄로 알 수 없다**(T394). 웹과 API의 호스트가 달라 웹이 BFF를 부르지 않으므로, BFF가 답하지 않아도 문서는 200이다.
모든 Pod가 5분 동안 준비되지 않으면 메일로 알린다(아래 "BFF 준비 경보"). 그보다 작은 장애는 BFF Pod의 준비 상태(`kubectl get pods -n tooday`)와 [ALB 액세스 로그](../operations/deployment.md#alb-액세스-로그)에서 API 호스트로 온 요청의 응답 코드로 본다.
502·503·504와 함께 460도 본다. BFF가 답 없이 멈추면 웹의 요청 상한(30초)이 ALB의 유휴 시간(60초)보다 먼저 와서 브라우저가 연결을 끊고, ALB는 이것을 [460](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html)으로 남길 수 있다. 그러면 5xx 지표에는 나타나지 않는다.
문서와 설정 값으로 본 것이고 실제 ALB에서는 재지 않았다.

같은 실패에 라이브러리가 찍은 줄(`QueryCollection …`, `TanStack DB error …`)이 함께 남을 수 있다. 실패한 화면 수는 `ssr_route_failed`로 센다. `TanStack DB error …` 줄에는 `projects:<사용자 id>`처럼 사용자 id가 든 컬렉션 이름이 있을 수 있어 개인정보로 다룬다.

원문 이메일은 로그에 없다. 특정 이메일을 찾으려면 서버 시크릿으로 같은 HMAC(`createEmailHasher`)을 계산해 `emailHash`로 검색한다.

**자주 쓰는 조회 예** (운영, CloudWatch Logs Insights)

콘솔의 Logs Insights에서 위 로그 그룹과 기간을 고르고 실행한다. 같은 줄이 두 번 모일 수 있으므로 수가 중요하면 `requestId`로 겹친 줄을 확인한다.

```
# 보안 이벤트 전부(소유자 운영 명령 포함)
fields @timestamp, message, userId, user, ip, requestId
| filter @logStream like /^tooday\.bff-.+\.(bff|owner-command)$/ and category = "security"
| sort @timestamp desc

# 한 사용자 관련 이벤트(소유자 운영 명령으로 그 사용자의 기록을 읽은 것 포함)
fields @timestamp, message, ip, requestId
| filter @logStream like /^tooday\.bff-.+\.(bff|owner-command)$/ and category = "security" and userId = "<USER_ID>"
| sort @timestamp desc

# 리프레시 재사용(탈취 신호)
fields @timestamp, userId, ip, requestId
| filter @logStream like /^tooday\.bff-.+\.bff$/ and message = "auth_refresh_reuse_detected"
| sort @timestamp desc

# IP별 로그인 실패 상위
filter @logStream like /^tooday\.bff-.+\.bff$/ and message = "auth_login_failed"
| stats count(*) as failures by ip
| sort failures desc
| limit 20

# 화면별 준비 실패(웹)
filter @logStream like /^tooday\.web-.+\.web$/ and message = "ssr_route_failed"
| stats count(*) as failures by routeId, httpStatus, causes
| sort failures desc

# 소유자 운영 명령을 누가 돌렸나(로그 그룹 /aws/eks/tooday-production/cluster, 명령은 @message에 있다)
fields @timestamp, user.username, @message
| filter @logStream like /^kube-apiserver-audit/ and objectRef.resource = "jobs" and verb = "create" and @message like /bff-owner-command-/
| sort @timestamp desc
```

**같은 조회** (로컬, JSON 로그 파일 + `jq`)

```bash
# 보안 이벤트 전부
jq -c 'select(.category == "security")' bff.log
# 한 사용자 관련 이벤트
jq -c 'select(.category == "security" and .userId == "<USER_ID>")' bff.log
# 리프레시 재사용(탈취 신호)
jq -c 'select(.message == "auth_refresh_reuse_detected")' bff.log
# IP별 로그인 실패 상위
jq -r 'select(.message == "auth_login_failed") | .ip' bff.log | sort | uniq -c | sort -rn | head
```

- 위 두 조회의 `<USER_ID>`에는 로그에 적힌 대로 소문자 id를 넣는다. `jq`는 글자가 같은지 보므로, 대문자로 넣으면 오류 없이 0줄이 나온다.
- 한 요청의 전체 흐름은 `requestId`(응답 헤더 `X-Request-Id`)로 일반 로그와 이어서 본다.

### 감사 기록 (`audit_events`)

계정을 바꾼 사실은 PostgreSQL의 표 `audit_events`에도 남는다(T246). 바꾼 행과 한 트랜잭션으로 커밋되므로, 요청이 그 뒤에 500으로 끝나거나 로그가 모이지 않아도 있다.
계정이 언제 바뀌었는지는 이 표로 본다. 이 표에는 IP, 이메일, 이름, 세션 id가 없다.

IP는 같은 `request_id`의 보안 이벤트 줄에 있다(로그 120일). 요청이 그 줄을 찍기 전에 실패했으면 BFF 로그에는 IP가 없다. 이때는 [ALB 액세스 로그](../operations/deployment.md#alb-액세스-로그)(92일)에서 시각과 경로로 찾는다.
ALB 로그에는 요청 id가 없고 빠지는 줄이 있을 수 있어, 같은 때 같은 경로의 요청이 여럿이면 하나로 좁히지 못할 수 있다. 두 기간이 지나면 어디서 온 요청인지 알 수 없다.

| `event` | DB에서 바뀐 것 |
| --- | --- |
| `auth_signup` | 가입해 계정이 생겼다 |
| `auth_password_changed` | 비밀번호와 세션 무효화 시각이 바뀌었다 |
| `auth_logout_all` | 모든 기기에서 로그아웃해 세션 무효화 시각이 바뀌었다 |
| `auth_account_delete_started` | 계정 삭제가 세션을 끊으려고 세션 무효화 시각을 바꿨다. 로그에는 없는 이름이다 |
| `auth_account_deleted` | 계정과 데이터가 지워졌다. 앞에 `request_id`가 같은 `auth_account_delete_started`가 있다. 그 행만 있고 이 행이 없으면 삭제는 거절됐거나 실패했고 계정이 남아 있다 |
| `auth_sessions_revoked_by_operator` | 운영자 도구(2.1)가 세션 무효화 시각을 바꿨다. `request_id`는 비어 있고 누가 실행했는지는 남지 않는다 |

한 사용자의 기록을 시간순으로 본다. 계정을 지운 뒤에도 남아 있다. 앱의 DB 계정은 이 표를 읽을 수 없으므로 소유자 운영 명령(1.2)을 쓴다.

```sh
bun scripts/owner-command.ts audit-events <USER_ID>
```

- 행마다 `audit_event` 한 줄(`occurredAt`, `event`, `requestId`)을 찍고, 끝에 `audit_events_read_by_operator`로 행 수를 남긴다. `<USER_ID>`의 대소문자는 가리지 않는다. 없는 사용자면 행 수가 0이다.

- 행이 없다고 바뀌지 않은 것은 아니다. T246 배포가 끝나기 전과 옛 이미지로 되돌린 동안의 변경은 행이 없으니 위 로그(120일)의 보안 이벤트에서 찾는다. 그 변경이 요청 도중 500으로 끝났으면 로그에도 없을 수 있다.
- 행은 DB의 변경이 커밋됐다는 뜻이다. 요청이 성공했다거나 Redis의 세션까지 지워졌다는 뜻은 아니다.
- 로그인, 리프레시 재사용, 전체 폐기(2.2)는 `users`를 바꾸지 않으므로 여기 없다. 로그에서 찾는다.
- `request_id`는 형식이 맞으면 클라이언트가 보낸 값을 그대로 쓴다. 유일하다는 보장이 없으니 시각과 함께 본다.
- 보존 기간은 1년이다. 앱의 Pod마다 켜질 때와 그 뒤 하루에 한 번 지난 행을 지운다(T248). 앱이 켜져 있어도 하루쯤 더 남을 수 있고, 앱이 꺼져 있거나 지우기가 실패하는 동안은 계속 남는다. 사흘 동안 끝나지 않으면 메일로 알린다(아래 "감사 기록 정리 경보").
- 지운 행은 RDS 자동 백업에 7일 더 남는다. 손으로 만든 스냅샷과 DB를 지울 때 만든 마지막 스냅샷에는 그 스냅샷을 지울 때까지 남는다.
- 앱의 DB 계정은 이 표에 넣고, 1년이 지난 행을 지우는 함수를 부를 수만 있다. 읽거나 고치거나 1년이 지나지 않은 행을 지울 수 없다(T253, T248). 앱의 비밀이 샜다면 1년 안의 행은 있던 그대로 믿을 수 있지만 거짓 행이 더해졌을 수 있다. 소유자의 비밀이 샜다면 행을 고치고 지울 수 있으므로 이 표도 그대로 믿지 않는다.

**대응 기준 예**

- 한 사용자에게 `auth_refresh_reuse_detected`가 나왔다 → 2.1로 그 사용자 세션을 모두 폐기하고, 비밀번호 변경을 안내한다.
- 여러 사용자에게 동시에 나왔다 → 토큰 저장소를 방금 복구했는지(Redis 주 서버 교체, 백업 복원) 먼저 본다. 아니면 리프레시 저장소나 클라이언트 유출을 의심하고 2.2를 검토한다.
- 한 IP에서 `auth_login_failed`가 몰린다 → 크리덴셜 스터핑이다. 레이트 리밋이 막는지(`rate_limited`) 확인하고, 필요하면 인프라(WAF)에서 차단한다.
- `session_cutoff_cache_error`(warn, 분당 1회로 제한)가 5분 넘게 이어진다 → Redis가 느리거나 멈춘 상태다. 인증 요청마다 최대 250ms가 더해지고 `sessions_valid_after` DB 조회가 늘어난다. Redis 상태와 DB 부하를 확인하고, 복구가 늦어지면 Redis를 재시작하거나 교체한다. `session_cutoff_cache_write_gave_up`(error)이 나왔다면 그 사용자의 옛 토큰이 최대 30초 남을 수 있으니, 필요하면 2.1로 세션을 다시 폐기한다.

### BFF 준비 경보 (T397)

메일의 제목에 `tooday-production-bff-not-ready`가 있으면 이 경보다. 5분 내내 BFF의 어느 Pod도 준비 점검(`/ready`)에 200으로 답하지 않았거나, 그 로그가 모이지 않았다는 뜻이다.
**사용자가 아무것도 저장하거나 불러오지 못하고 있을 수 있으므로 바로 본다.** 메일은 울릴 때 한 통뿐이고, 고칠 때까지 다시 오지 않는다.

```sh
kubectl get pods -n tooday -l app.kubernetes.io/name=bff -o wide
```

| 보이는 것 | 뜻 | 할 일 |
| --- | --- | --- |
| 모두 `Running`인데 `READY`가 `0/1` | 떠 있지만 준비 점검이 실패한다. 준비 점검은 DB만 본다 | Pod의 로그에서 `readiness_check_failed`의 `code`와 `field_message`를 본다. 되풀이되지 않는 줄이라 장애가 시작된 때로 거슬러 찾는다. RDS의 상태와 이벤트도 본다. 연결 한도의 문구면 위 "DB에 붙지 못할 때"를 따른다. **이 줄이 없으면** 프로세스가 답하지 않는 것일 수 있으므로 `kubectl describe pod -n tooday <Pod>`의 이벤트를 본다 |
| `CrashLoopBackOff`, `Error` | 켜지다가 끝난다 | `kubectl logs -n tooday <Pod> --previous`에서 `process_fatal_error`의 `field_message`를 본다. **이 줄이 없으면** 메모리 한도를 넘었거나 강제로 끝난 것일 수 있다. `kubectl describe pod -n tooday <Pod>`의 `Last State`에서 이유(`OOMKilled` 등)와 종료 코드를 [본다](https://docs.cloud.google.com/kubernetes-engine/docs/troubleshooting/crashloopbackoff-events). 방금 배포한 뒤면 production overlay의 `newTag`를 앞 커밋으로 되돌린다 |
| `Pending`, `ImagePullBackOff`, 그 밖의 상태, Pod가 없음 | 뜰 노드나 이미지, 설정이 없다 | `kubectl describe pod -n tooday <Pod>`의 이벤트를 본다. Pod가 없으면 `kubectl describe deployment -n tooday bff`를 본다 |
| `READY`가 `1/1`인 Pod가 있다 | 이미 나았거나, 로그가 모이지 않는다 | 로그 그룹에 새 줄이 없으면 [배포 문서의 "수집이 멈췄을 때"](../operations/deployment.md#수집이-멈췄을-때)를 따른다. 새 줄이 있는데 풀리지 않으면 `deploy/terraform/alarms.tf`의 지표 필터를 본다 |
| `kubectl`이 클러스터에 닿지 못한다 | 클러스터나 내 접속의 문제다 | EKS 클러스터와 노드의 상태를 AWS 콘솔에서 본다 |

- 준비 점검이 다시 200으로 답한 1분이 지나면 경보가 풀리고 메일이 온다. 문서로 따진 것이고 실제 AWS에서는 재지 않았다.

### API 밖 점검 경보 (T404)

메일의 제목에 `tooday-production-api-unreachable`이 있으면 이 경보다. 3분 내내 Route 53이 밖(도쿄·싱가포르·오리건)에서 부른 `https://<API_HOST>/health`를 건강하지 않다고 봤거나, 그 지표가 없었다는 뜻이다. 경보와 토픽은 us-east-1에 있다.
**사용자가 API에 닿지 못하고 있을 수 있으므로 바로 본다.** BFF 준비 경보도 함께 울렸으면 그 절을 먼저 따른다. 메일은 울릴 때 한 통뿐이고, 고칠 때까지 다시 오지 않는다.

먼저 내 자리에서 같은 요청을 해 본다. 본문이 `{"status":"ok"}`여야 한다.

```sh
curl -sS -o - -w '\n%{http_code}\n' https://<API_HOST>/health
aws route53 get-health-check-status --health-check-id "$(aws route53 list-health-checks --query "HealthChecks[?HealthCheckConfig.FullyQualifiedDomainName=='<API_HOST>'].Id | [0]" --output text)" --query "HealthCheckObservations[].[Region, StatusReport.Status]" --output text
```

| 보이는 것 | 뜻 | 할 일 |
| --- | --- | --- |
| 이름을 풀지 못한다(`Could not resolve host`) | DNS 레코드가 없거나 바뀌었다 | API 호스트의 레코드가 지금 ALB를 가리키는지 본다. Ingress를 고쳐 ALB가 다시 만들어졌으면 새 ALB의 주소로 바꾼다 |
| 연결이 안 되거나 시간이 넘는다 | ALB, 리스너(443), 보안 그룹의 문제다 | `kubectl describe ingress -n tooday`의 이벤트와 주소, AWS 콘솔의 ALB 리스너와 보안 그룹을 본다 |
| 404나 다른 본문이 온다 | 요청이 BFF가 아닌 곳으로 간다 | Ingress의 `<API_HOST>` 규칙이 `deploy/terraform/terraform.tfvars`의 `api_host`와 같은지, 규칙이 `bff` 서비스를 가리키는지 본다 |
| 502·503·504 | ALB가 BFF의 대상에 닿지 못한다 | `kubectl get pods -n tooday -l app.kubernetes.io/name=bff`를 보고, 위 "BFF 준비 경보"의 표를 따른다 |
| 내 자리에서는 `{"status":"ok"}`가 온다 | 나았거나, 점검기가 있는 리전에서만 닿지 않거나, 점검이 다른 주소를 본다 | 위 두 번째 명령에서 리전마다의 결과를 본다. 모두 실패하면 점검의 주소(`api_host`)와 ALB 액세스 로그에서 `/health` 요청이 들어오는지 본다 |

- 점검이 다시 건강해진 1분이 지나면 경보가 풀리고 메일이 온다. 문서로 따진 것이고 실제 AWS에서는 재지 않았다.
- 이 경보는 인증서를 보지 않는다. 인증서가 만료돼도 울리지 않는다.

### 감사 기록 정리 경보 (T259)

메일의 제목에 `tooday-production-audit-retention-overdue`가 있으면 이 경보다. UTC 날짜로 사흘을 꽉 채우는 동안 정리가 한 번도 끝나지 않았다는 뜻이다. 마지막으로 끝난 날이 1일이면 5일 0시(UTC, 한국 시각 오전 9시) 무렵에 울린다.
급한 침해 신호는 아니다. 고칠 때까지 1년이 지난 감사 기록이 더 남는다. 메일은 울릴 때 한 통뿐이고, 고칠 때까지 다시 오지 않는다.

Logs Insights에서 최근 7일을 본다.

```
fields @timestamp, message, deleted, field_message
| filter @logStream like /^tooday\.bff-.+\.bff$/ and message like /^audit_events_prune/
| sort @timestamp desc
```

| 최근 사흘에 보이는 줄 | 뜻 | 할 일 |
| --- | --- | --- |
| `audit_events_prune_failed` | 돌았지만 실패했다 | `field_message`의 DB 오류를 고친다. `job stopped before it finished`면 앱이 꺼지며 멈춘 것이다. 사흘 내내 이 줄뿐이면 Pod가 왜 자꾸 꺼지는지 본다 |
| `audit_events_prune_unfinished` | 지울 것이 한 번에 지우는 양보다 많다 | `deleted`가 날마다 최대(500,000)면 `apps/bff/src/index.ts`의 `startAuditRetention`에 `limits`를 주어 배치 수를 올린다. `apps/bff/src/platform/delete-in-batches.ts`의 기본값을 올리면 토큰과 삭제 표식 정리까지 함께 바뀐다 |
| 아무것도 없고 BFF의 다른 줄은 있다 | 정리가 돌지 않았거나, T259 전 이미지로 되돌렸다 | 배포된 이미지의 커밋을 본다. T259가 든 이미지면 아래처럼 다시 띄운다 |
| BFF의 줄이 하나도 없다 | 앱이 꺼져 있거나 로그가 모이지 않는다 | Pod가 떠 있으면 [배포 문서의 "수집이 멈췄을 때"](../operations/deployment.md#수집이-멈췄을-때)를 따른다. 정리는 됐을 수 있다 |
| `audit_events_pruned` | 이미 다시 끝났거나, 경보가 이 줄을 세지 못한다 | 오늘 처음 나왔으면 기다린다. 날마다 있는데 울렸으면 `deploy/terraform/alarms.tf`의 지표 필터를 본다 |

- 고친 뒤 바로 돌려 보려면 `kubectl rollout restart -n tooday deployment/bff`를 한다. Pod가 켜질 때 한 번 돈다. `audit_events_pruned`가 나오면 된 것이다.
- 풀렸다는 메일은 다시 끝난 날이 지난 뒤(다음 날 0시 UTC 무렵)에 온다. 경보는 다 지난 날만 센다.
