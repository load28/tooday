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

**계획된 회전 (유출 의심 없음, 무중단)**

1. 새 키를 만든다. 예: `openssl rand -base64 48`. 프로덕션에서는 32바이트 이상이어야 하고 개발용 기본값은 쓸 수 없다. `BFF_JWT_SECRET_PREVIOUS`가 현재 키와 같아도 기동이 실패한다. 어기면 모두 기동 실패다.
2. 배포 환경 변수를 이렇게 바꾼다.
   - `BFF_JWT_SECRET_PREVIOUS` = 지금의 `BFF_JWT_SECRET` 값
   - `BFF_JWT_SECRET` = 새 키
3. 모든 인스턴스를 재배포한다. 이전 키로 서명된 토큰도 계속 검증되므로 사용자는 끊기지 않는다.
4. 액세스 토큰 TTL(기본 15분)에 여유를 더한 시간이 지나면 `BFF_JWT_SECRET_PREVIOUS`를 지우고 다시 배포한다. 이 시점부터 이전 키로 서명된 토큰은 401이 된다.

**긴급 회전 (키 유출 의심)**

- `BFF_JWT_SECRET`을 새 키로 바꾸고, `BFF_JWT_SECRET_PREVIOUS`는 **설정하지 않는다**. 유출된 키를 계속 받아 주면 안 된다.
- 재배포하는 순간 모든 액세스 토큰이 401이 된다. 웹과 앱은 리프레시 토큰으로 자동 재발급받는다. 리프레시 토큰은 JWT 키와 무관한 불투명 토큰이라 영향받지 않는다.
- 공격자가 리프레시 토큰까지 가졌을 수 있다면 2.2(전체 세션 폐기)도 함께 한다.

### 1.2 그 밖의 시크릿

| 시크릿 | 회전 방법 | 영향 |
| --- | --- | --- |
| `DATABASE_URL` 비밀번호 | DB에서 새 비밀번호 설정 → env 교체 → 재배포 → 옛 비밀번호 폐기 | 재배포 동안 짧은 연결 오류 |
| `REDIS_URL` 비밀번호/ACL | Redis ACL에 새 사용자·비밀번호 추가 → env 교체 → 재배포 → 옛 계정 삭제 | 없음(순서를 지킬 때) |
| GitHub Actions 시크릿 | 저장소 Settings → Secrets에서 교체 | 다음 워크플로부터 적용 |

시크릿이 git 히스토리에 커밋된 것이 확인되면 **즉시 회전**한다. 히스토리를 고쳐 쓰는 것은 회전의 대신이 아니다.
CI의 gitleaks(`security.yml`)가 새 커밋을 검사한다.

## 2. 세션 폐기

세션 = 리프레시 토큰 계열(`sessionId`)이다. 액세스 토큰은 요청마다 세션 생존 여부(`isSessionLive`)를 확인하므로, 세션을 폐기하면 그 세션의 액세스 토큰도 **즉시** 401이 된다.
비밀번호 변경·모든 기기 로그아웃은 `users.sessions_valid_after`를 초 단위로 갱신해, 저장소에서 놓친 세션(Redis 인덱스 공백 등)도 같은 기준으로 거부한다.

비밀번호 변경·모든 기기 로그아웃·계정 삭제는 `revoked` 메시지를 Redis pub/sub 채널 `sync`로 발행해, **모든 인스턴스**의 그 사용자 SSE(`/sync/events`) 연결을 즉시 끊는다(T052 A).

> 주의: 아래 운영자 수동 폐기(SQL·`redis-cli`)는 이 브로드캐스트를 거치지 않는다. 이미 열린 SSE는 연결 수명 상한(기본 15분)까지 유지될 수 있다. Redis pub/sub이 끊겨 있던 동안 발행된 폐기 알림도 마찬가지다.

### 2.1 사용자 단위

- **사용자 본인이 하는 경우**
  - 설정 → 보안 → "모든 기기에서 로그아웃" (`auth.logoutAll`)
  - 또는 "비밀번호 변경" (`auth.changePassword`). 이 경우 이 기기는 새 세션으로 유지되고, 다른 기기는 모두 끊긴다.
- **운영자가 하는 경우** (계정 탈취 신고 등): 아래 중 해당 저장소 하나를 쓴다. `<USER_ID>`는 users.id(UUID)다.
  - **PostgreSQL** (`REDIS_URL` 미설정 시 기본)
    - 앱의 회전·폐기와 같은 세션 잠금(`pg_advisory_xact_lock(7002, …)`)을 먼저 잡고 지운다. 잠금 없이 지우면 그 순간 진행 중이던 회전이 쓴 새 토큰이 남아 세션이 계속 살아 있다.
    ```sql
    BEGIN;
    SELECT pg_advisory_xact_lock(7002, hashtext(session_id::text))
    FROM (SELECT DISTINCT session_id FROM refresh_tokens WHERE user_id = '<USER_ID>') AS sessions;
    DELETE FROM refresh_tokens WHERE user_id = '<USER_ID>';
    COMMIT;
    ```
  - **Redis** (`REDIS_URL` 설정 시)
    - 사용자 인덱스 `user-sessions:<USER_ID>`에 그 사용자의 세션 ID가 들어 있다.
    - 이 인덱스는 T051 D를 배포한 뒤 발급·회전된 세션만 담는다. 배포 전에 발급되어 인덱스에 없는 토큰, 또는 폐기 중 경합으로 인덱스에서 빠진 토큰은 `users.sessions_valid_after`가 끊는다. changePassword·logoutAll이 이 시각(초 단위)을 찍으면, 그보다 이른 세션·액세스 토큰은 401이 된다. 그래도 전부 끊어야 하면 2.2의 전체 폐기를 쓴다.
    - 앱의 `revokeAllForUser`와 같은 순서로 지운다 (`redis-cli`):
      1. `SMEMBERS user-sessions:<USER_ID>` → 세션 ID 목록
      2. 세션 ID마다 `SMEMBERS session:<SESSION_ID>` → 토큰 해시 목록, 해시마다 `DEL refresh:<HASH>`, 그다음 `DEL session:<SESSION_ID>`
      3. `DEL user-sessions:<USER_ID>`
- 끊은 뒤 사용자에게 비밀번호 변경을 안내한다. 비밀번호 재설정 메일은 아직 없다(T051 후속).

### 2.2 전체 (모든 사용자)

리프레시 토큰 저장소 유출, 서명 키와 리프레시 토큰이 동시에 유출된 경우 등에 쓴다.

- **PostgreSQL:** `TRUNCATE refresh_tokens;`
- **Redis:** 리프레시 전용 DB라면 `FLUSHDB`. 다른 키와 함께 쓰는 DB라면 `refresh:*`, `session:*`, `user-sessions:*` 패턴을 `SCAN` + `DEL`로 지운다. 레이트 리밋 키는 남겨 둔다.
- **메모리 저장소(개발):** 프로세스를 재시작한다.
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

| 이벤트 | 의미 | 주요 필드 |
| --- | --- | --- |
| `auth_login_failed` | 로그인 실패 | `ip`, `emailHash`, `requestId` |
| `auth_login_succeeded` | 로그인 성공 | `ip`, `userId` |
| `auth_signup` | 가입 | `ip`, `userId` |
| `auth_refresh_reuse_detected` | 회전된 리프레시 토큰 재사용 = 탈취 신호. 해당 세션 계열은 자동 폐기된다 | `ip`, `userId` |
| `rate_limited` | 레이트 리밋 초과(429). SSE 동시 연결 상한(`rule: sseConnections`)은 429 대신 재접속 대기(`retry`)만 담은 200 스트림으로 답한다 | `ip`, `rule`, `userId` |
| `auth_password_changed` | 비밀번호 변경(다른 기기 세션 전부 폐기됨) | `userId`, `requestId` |
| `auth_logout_all` | 모든 기기에서 로그아웃 | `userId`, `requestId` |
| `auth_account_deleted` | 계정 삭제(하드 삭제). 삭제 후에도 `userId`만 남는다 | `userId`, `requestId` |
| `forbidden_origin` | 허용되지 않은 Origin의 변경 요청(403) | `ip`, `requestId` |

운영 로그(보안 이벤트 아님) 중 다중 인스턴스 동작(T052 A)과 관련된 것:

| 로그 | 의미 |
| --- | --- |
| `sync_broker_subscribe_failed` / `sync_broker_publish_failed` (warn, 1분 1회) | Redis pub/sub 장애 — 다른 인스턴스로 변경 신호·폐기 알림이 가지 않는다. 같은 인스턴스는 계속 동작 |
| `sync_broker_resubscribed` (info) | 구독 연결 복구 — 로컬 SSE 구독자마다 따라잡기 신호 1회를 0~5초 안의 무작위 시점에 보낸다 |

원문 이메일은 로그에 없다. 특정 이메일을 찾으려면 서버 시크릿으로 같은 HMAC(`createEmailHasher`)을 계산해 `emailHash`로 검색한다.

**자주 쓰는 조회 예** (JSON 로그 + `jq`)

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

- 한 요청의 전체 흐름은 `requestId`(응답 헤더 `X-Request-Id`)로 일반 로그와 이어서 본다.

**대응 기준 예**

- 한 사용자에게 `auth_refresh_reuse_detected`가 나왔다 → 2.1로 그 사용자 세션을 모두 폐기하고, 비밀번호 변경을 안내한다.
- 여러 사용자에게 동시에 나왔다 → 리프레시 저장소나 클라이언트 유출을 의심하고 2.2를 검토한다.
- 한 IP에서 `auth_login_failed`가 몰린다 → 크리덴셜 스터핑이다. 레이트 리밋이 막는지(`rate_limited`) 확인하고, 필요하면 인프라(WAF)에서 차단한다.
- `session_cutoff_cache_error`(warn, 분당 1회로 제한)가 5분 넘게 이어진다 → Redis가 느리거나 멈춘 상태다. 인증 요청마다 최대 250ms가 더해지고 `sessions_valid_after` DB 조회가 늘어난다. Redis 상태와 DB 부하를 확인하고, 복구가 늦어지면 Redis를 재시작하거나 교체한다. `session_cutoff_cache_write_gave_up`(error)이 나왔다면 그 사용자의 옛 토큰이 최대 30초 남을 수 있으니, 필요하면 2.1로 세션을 다시 폐기한다.
