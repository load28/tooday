# T258 — 소유자의 DB 비밀번호를 Terraform 상태에 남기지 않는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: 2026-12-23

## 배경

[T256](T256-app-secrets-out-of-terraform-state.md) 뒤에 Terraform 상태에 남은 비밀은 표의 소유자(RDS 마스터)의 비밀번호 하나다. `deploy/terraform/data-stores.tf`의 `random_password.db`, RDS의 `password`, `secrets.tf`의 `bff_migrate`에 원문으로 들어간다. DB에서 가장 넓은 권한이고, 상태 버킷을 읽는 사람과 계획 파일을 받는 사람이 모두 본다. 설계의 실측에서 지금 코드는 상태에 1개, 두 번째 계획부터 계획 파일에도 1개를 남겼다.

### 공식 문서

- Terraform [쓰기 전용 인자](https://developer.hashicorp.com/terraform/language/manage-sensitive-data/write-only): AWS 예시가 이 PR과 같은 모양이다. 만든 비밀번호를 Secrets Manager에 쓰고, 임시 자원으로 다시 읽어, `aws_db_instance`의 `password_wo`에 준다.
- RDS [DB 인스턴스 설정](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ModifyInstance.Settings.html), New master password: "The change is applied asynchronously, as soon as possible. This setting ignores the apply immediately setting." 우리 `apply_immediately = false`에서도 유지 관리 시간을 기다리지 않는다.
- RDS [Secrets Manager로 마스터 비밀번호 관리](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html): 기본으로 7일마다 회전한다. 아래 비교에 쓴다.
- aws 공급자 6.75.0 [`instance.go`](https://github.com/hashicorp/terraform-provider-aws/blob/v6.75.0/internal/service/rds/instance.go): `password_wo_version`이 바뀔 때만 새 비밀번호를 RDS에 보낸다.

## 작업 내용

목적 하나: 소유자의 DB 비밀번호를 Terraform 상태와 계획에 남기지 않는다. T256이 Redis 토큰에 쓴 방법을 그대로 쓴다.

1. `data-stores.tf`: 임시 자원으로 만든 비밀번호를 비밀 `tooday/<환경>/db-owner`에 먼저 쓰고, 쓴 버전을 다시 읽어 RDS(`password_wo`)에 준다.
2. `secrets.tf`: `bff_migrate`를 쓰기 전용 인자로 바꾸고 같은 값을 준다.
3. `variables.tf`: `db_owner_password_version`(기본 1). 하나 올리는 것이 회전이다.
4. 테스트
   - `scripts/fake-aws.ts`: 요청의 서명에 적힌 서비스로 나누고, RDS의 만들기, 바꾸기, 조회를 답한다. 받은 설정을 그대로 돌려준다.
   - `tests/with-fake-aws/app_secrets.tftest.hcl`, `scripts/ci/terraform-app-secrets.test.ts`: 소유자 비밀번호의 대체 값을 없애고 서버가 받은 값을 비교한다.
   - `apps/bff/src/owner-command.test.ts`: 비밀번호가 다르면 1로 끝난다. 런북의 확인이 이 종료 코드에 기댄다.
5. 문서: `incident-response.md` 1.2의 "소유자의 비밀번호 회전", `deployment.md`의 "Terraform 상태와 비밀"과 옮기는 순서.

| 안 | 판정 |
| --- | --- |
| **`db-owner`에 먼저 쓰고 다시 읽어 두 곳에 준다** | **고름.** 공식 예시, T256과 같은 모양이다. 상태와 계획에 0개다 |
| 임시 값을 두 곳에 바로 준다 | 임시 값은 apply마다 새로 만들어진다. `bff-migrate` 쓰기가 실패한 뒤 다시 apply하면 RDS와 다른 값이 들어간다(설계 실측) |
| `bff-migrate`에 쓰고 거기서 다시 읽는다 | 주소에 RDS의 이름이 있어 순환이다 |
| RDS가 비밀번호를 맡는다(`manage_master_user_password`) | 어긋남이 없다. 대신 7일마다 저절로 바뀌고 `bff-migrate-secrets`는 최대 1시간 늦어, 그동안 마이그레이션 Job과 소유자 명령이 실패한다. 비밀의 이름을 apply 뒤에야 알아 overlay와 External Secrets의 권한도 바뀐다. 마이그레이션 계정을 마스터에서 떼면 마스터의 비밀번호를 읽는 곳이 없어지므로 그때 다시 본다 |

앱, 매니페스트, External Secrets의 권한, 앱의 네 값, Redis 토큰, RDS의 나머지 설정은 바꾸지 않는다.

### 설계와 다른 점

- **번호가 각자의 변수를 따르는지 본다.** Redis는 2, 소유자는 3으로 함께 올리고 네 자원의 번호를 확인한다. 시안은 둘 다 2로 올려, 소유자의 번호가 Redis의 변수를 따라도 통과했을 것이다.
- **비밀 일곱 개가 서로 다른지 본다.** 앱의 DB 비밀번호에 소유자의 것을 주는 변이를 잡는다. T256의 테스트가 잡던 것이다.
- **비밀이 하나였던 환경(T253 전)은 T256의 코드로 먼저 옮긴다.** 그 환경의 앱은 소유자로 DB에 붙는다. 이 코드를 바로 apply하면 떠 있는 앱의 비밀번호가 바뀐다.
- **Secret을 새로 읽은 것을 보고 나서 확인한다.** 옛 Secret으로 확인하면 어긋난 RDS에서도 통과할 수 있다. ExternalSecret의 `refreshTime`으로 본다.

## 실패와 회전 실측

CI 임시 커밋에서 진짜 aws 공급자 6.75.0을 가짜 AWS에 붙이고, 이 PR의 `data-stores.tf`, `secrets.tf`, `variables.tf`를 그대로 apply했다(실행 51200484044, 옮기기와 되돌리기는 51201229826). 보안 그룹과 파라미터 그룹의 참조만 글자로 바꿨다. 서버가 받은 값을 비교했다.

| 상황 | 직후 | 그대로 다시 apply | 번호를 하나 더 올려 apply |
| --- | --- | --- | --- |
| 회전에서 RDS가 거절(`InvalidDBInstanceState`) | RDS와 `bff-migrate`가 모두 옛 값 | 성공하는데 **다르다** | **같다**(그대로 다시 한 뒤에도, 바로 올려도) |
| 회전에서 `bff-migrate` 쓰기가 거절 | 다르다 | 같다 | 재지 않음 |
| 만들 때 RDS가 거절 | 비밀이 아직 없다 | 같다 | 재지 않음 |
| 만들 때 `bff-migrate` 쓰기가 거절 | 비밀이 아직 없다 | 같다 | 재지 않음 |
| T258 전에서 옮길 때 RDS가 거절 | 모두 옛 값 | 성공하는데 **다르다** | **같다** |

- 거절이 없으면 회전 한 번에 세 곳이 같아지고, 번호가 그대로면 다음 계획은 `No changes`다. 회전의 계획이 바꾸는 것은 RDS와 두 비밀의 버전뿐이다.
- 비밀번호는 만들 때, 실패한 뒤, 회전한 뒤의 상태와 계획에 하나도 없었다.
- 처음 만들 때 끊긴 것은 그대로 다시 apply해도 이어진다. 공급자가 만들지 못한 RDS를 상태에 남기지 않기 때문이다.
- T258 전의 코드에서 한 번의 apply로 옮기면 세 곳이 새 비밀번호로 같아지고 상태에서 옛 값이 없어진다. 옛 값은 그때의 계획 파일에 있다.
- 되돌리면 첫 apply가 `Provider produced inconsistent final plan`으로 실패하고 RDS만 새 비밀번호가 된다. 그대로 한 번 더 apply하면 같아진다. 되돌리면서 `db-owner`는 지워지는데 복구 기간이 7일이라, 그 안에 다시 적용하면 같은 이름을 만들지 못할 것이다(재지 않은 판단이다).
- 첫 실행(51199603177)의 같은 실측은 준비 파일에 값 하나가 빠져 계획이 실패했다. 무효라 쓰지 않았다.
- 틀린 비밀번호로 소유자 명령을 돌리면 `owner_command_failed`, `password authentication failed for user …`, 종료 코드 1이다(PostgreSQL 16). 맞는 비밀번호와 런북의 0으로 채운 id면 `audit_events_read_by_operator`의 `count`가 0이고 종료 코드 0이다.

## 변이

CI 임시 커밋으로 하나씩 재고 되돌렸다(실행 51199603177). 바꾸지 않은 상태가 같은 실행에서 5개 통과했다.

| 바꿈 | 결과 |
| --- | --- |
| RDS에 만든 값을 바로 주기, `bff-migrate`에 만든 값을 바로 주기(절반만 고친 것) | 실패(2, 2개) |
| 다시 읽을 때 `version_id` 빼기 | 실패(`terraform test`가 비밀을 읽지 못한다) |
| `db-owner`, RDS, `bff-migrate`의 번호를 각각 1로 고정, `db-owner`만 고정하고 나머지는 변수를 바로 따르기 | 실패(번호 비교) |
| 소유자의 번호가, 또는 `bff-migrate`의 번호가 Redis의 변수를 따르기 | 실패(번호 비교) |
| `bff`의 번호가 소유자의 번호를 따르기 | 실패(2개) |
| 비밀번호를 상태에 남는 `resource`로 만들기 | 실패(2개) |
| `resource`로 만들어 RDS의 `password`에, 또는 `bff-migrate`의 `secret_string`에 바로 주기 | 실패(번호 비교) |
| 앱의 DB 비밀번호에 소유자의 것 | 실패(1개) |
| 소유자의 비밀번호를 16자로, 소유자의 주소에 앱 계정 | 실패(1, 1개) |
| 소유자 명령이 실패해도 0으로 끝나기 | 실패(`owner-command.test.ts` 5개) |

17개를 모두 잡았고 살아남은 것은 없다. "번호 비교"는 `terraform test`의 `assert`가 먼저 멈춰 값 비교까지 가지 않았다는 뜻이다.

## 한계

- **진짜 AWS에서는 돌리지 않았다.** RDS가 새 비밀번호를 받기까지 얼마나 걸리는지 재지 않았다. `refreshTime`도 문서로만 확인했다.
- **실패한 apply를 그대로 다시 하면 어긋나는 것은 구조로 막지 못했다.** 번호를 상태에 적는 것은 공급자이고, RDS는 비밀번호가 언제 바뀌었는지 답하지 않아 Terraform이 알 수 없다. 그래서 런북이 번호를 하나 더 올리게 하고, 새 비밀번호로 붙어 본 것으로 끝낸다. 이 PR 전의 코드(`-replace=random_password.db`)도 같았다(설계 실측). RDS가 비밀번호를 맡으면 없어진다.
- 새 테스트의 "끊긴 apply"는 자원을 나눠 성공한 apply다. 거절당한 apply는 위의 실측으로만 봤고 CI가 계속 보지는 않는다. `terraform test`는 apply 오류 뒤로 이어 가지 못한다.
- 가짜 서버는 RDS를 지우라는 요청에 "이미 없다"고 답한다. 공급자는 RDS를 지울 때도 1분을 먼저 기다리는데, 이 테스트가 보려는 것이 아니다.
- **terraform job이 약 2분 길어진다.** 공급자가 RDS를 만들고 바꿀 때마다 1분을 먼저 기다리고, 이 값은 설정으로 바꿀 수 없다. `terraform test`의 제한은 4분에서 8분으로 올렸다.
- 새 테스트는 상태만 본다. 계획 파일은 위의 실측으로 확인했다.
- 소유자 비밀번호의 사본이 하나 는다(`db-owner`). 클러스터는 읽지 못한다.

## 완료 기준

- [x] 만들기, 끊긴 뒤 이어 하기, 회전 뒤의 상태에 비밀 일곱 개가 하나도 없다
- [x] RDS가 받은 비밀번호, `db-owner`, `bff-migrate`의 주소 안 비밀번호가 만들 때와 회전 뒤에 각각 같다
- [x] 회전해도 `bff`는 다시 쓰이지 않는다
- [x] RDS가 거절한 회전을 그대로 다시 하면 어긋나고 번호를 하나 더 올리면 맞는 것을 이 PR의 코드로 확인한다
- [x] 틀린 비밀번호의 소유자 명령은 1로 끝난다
- [x] 변이를 실측하고 임시 커밋을 되돌린다

## 대화 기록

> **사용자**: 주간한도 90프로까지 진행해보자

> **사용자**: 덧붙임도 개선하자 브랸치 지우는것 빼고

> **Claude(코디네이터, 설계 전달)**: tooday(저장소 load28/tooday) 개선 회차 90의 개발 세션입니다. PR 하나, T258 "소유자 DB 비밀번호를 Terraform 상태에서 빼기"를 맡습니다. PR을 열고 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> 1. 설계를 검토하고, 동의인지 이견인지 정합니다. [중략] 아키텍처가 직접 돌린 실측은 무효였고 실패·되돌리기 결과는 다른 세션의 출력에 기댄다고 했습니다. 그래서 "RDS를 바꾸다 실패 → 그대로 다시 apply하면 어긋남 → 번호를 하나 더 올리면 맞음"은 이 PR의 CI에서 유효하게 다시 확인합니다.
> 2. 최신 main에서 브랜치를 만들어 구현하고, 테스트와 문서(런북, docs/tasks의 태스크 문서와 index.md 행)를 저장소 규칙대로 씁니다. 런북에는 실패하면 그대로 다시 하지 말고 번호를 하나 더 올릴 것, 성공한 뒤 소유자 명령으로 실제로 붙어 볼 것이 들어갑니다.
> 3. 틀린 비밀번호로 소유자 명령을 돌려 종료 코드가 1인지 확인합니다.
> 4. 변이를 돌려 테스트가 절반만 고친 코드도 잡는지 봅니다. 살아남은 변이는 이유와 함께 태스크 문서의 한계에 적습니다. [중략]

> **Claude(개발)**: 설계에 동의합니다. `db-owner`에 먼저 쓰고 쓴 버전을 다시 읽는 구조를 그대로 구현합니다.

## 작업 로그

- 2026-12-23: 시안을 바탕으로 구현하고 테스트와 문서를 썼다. 임시 커밋으로 실패와 회전, 변이, 형식, 타입 검사를 재고 되돌렸다.
