# T177 — 마이그레이션 실행기가 죽으면 서버가 그 세션을 끝내 잠금을 푼다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-15
- 완료: 2026-12-15

## 배경

- 마이그레이션 연결은 대형 DDL이 끊기지 않도록 `statement_timeout`이 0이다(`apps/bff/src/platform/db/postgres.ts` `createPostgresMigrationDatabase`).
- 실행기 프로세스가 문장 도중 끝나면(Job `activeDeadlineSeconds` 900초, 축출) 커널이 연결을 닫지만, 서버는 다음 소켓 읽기 전까지 이를 모른다.
  그동안 서버는 DDL을 계속 돌리며 마이그레이션 잠금(`pg_try_advisory_lock(7001, hashtext('migrations'))`)과 테이블 잠금을 쥐고, 다음 배포의 Job이 기다린다.
  아키텍처 실측(PG 16): 잠금을 쥐고 `pg_sleep`을 돌던 클라이언트를 SIGKILL하면 `client_connection_check_interval`이 0(기본)일 때 3초 뒤에도 잠금과 문장이 남고, 1000이면 둘 다 사라진다.
- 48회차 후보 C("잠금 대기 1시간 vs Job 기한 900초")를 조사한 결과 이 어긋남 자체는 해가 없다. K8s Job 문서상 기한에 닿으면 Job이 실패하고 도는 Pod가 모두 끝난다.
  남는 문제는 끝난 실행기의 문장이 서버에 남는 것이라, 이 태스크로 다시 정의했다(49회차 아키텍처).

## 작업 내용

1. `postgres.ts`: `createPostgresMigrationDatabase`의 풀 설정에 `options: '-c client_connection_check_interval=1000'`을 싣는다.
   다른 타임아웃처럼 연결 시작 파라미터로 실려 세션마다 서버가 적용한다. 설정의 context는 user라 RDS를 포함해 어느 역할이든 세션에서 설정할 수 있다.
   앱 풀(`createPostgresDatabase`)은 바꾸지 않는다. 앱 문장은 `statement_timeout` 10초로 이미 상한이 있다.
2. `postgres.test.ts`:
   - 앱 풀은 `client_connection_check_interval`이 0, 마이그레이션 연결은 1s인지 `show`로 고정한다.
   - 자식 프로세스가 마이그레이션 연결로 잠금을 쥐고 `pg_sleep(30)`을 도는 동안 다른 세션은 잠금을 못 잡는다.
     자식을 SIGKILL하면 5초 안에 그 세션(자식이 알려 준 `pg_backend_pid()`)이 `pg_stat_activity`에서 사라지고 다른 세션이 잠금을 잡는다. 두 실행기가 겹칠 때 남은 쪽이 이어받는 경우이기도 하다.
     PG 16은 세션을 끝낼 때 advisory 잠금을 먼저 풀고 `pg_stat_activity` 항목을 나중에 지우므로(`postinit.c` `ShutdownPostgres`, `ipc.c` `shmem_exit` 순서), 두 조건이 함께 채워질 때까지 기다린 뒤 단언한다.
     테스트가 실패해도 그 세션이 잠금을 쥔 채 남지 않도록 끝에서 `pg_terminate_backend(pid)`로 정리한다.
3. `docs/conventions/db-migrations.md`: 배포에서는 900초 기한이 1시간 재시도보다 먼저 온다는 것과, 실행기 프로세스가 끝날 때 끊김 확인으로 잠금이 풀린다는 것.
   노드나 네트워크가 통째로 사라져 연결을 닫는 패킷이 오지 않는 경우는 이 확인으로 감지되지 않는다는 범위도 적는다.

근거: PostgreSQL 16 문서 `client_connection_check_interval`("allows long running queries to be aborted sooner if the kernel reports that the connection is closed",
"For the kernel itself to detect lost TCP connections reliably ... it may also be necessary to adjust the TCP keepalive settings"). 지원 플랫폼은 epoll 등 닫힘을 알릴 수 있는 커널이고 Linux(RDS, CI postgres:16)가 해당한다.
지원하지 않는 플랫폼의 서버는 0이 아닌 값을 연결 시작에서 거부한다(소스 `tcop/postgres.c` check 훅).

기각한 안:
- Job `podReplacementPolicy: Failed`: 끝나는 Pod와 새 Pod가 겹쳐도 advisory 잠금이 차례를 정하고, 끊김 확인으로 죽은 쪽 잠금이 곧 풀린다.
- 재시도 횟수를 900초에 맞추기: 코드 상수와 yaml 값이 묶여 한쪽만 바뀌면 다시 어긋난다. 기한이 먼저 오는 동작은 K8s 문서로 정해져 있다.

바뀌지 않는 것: 앱 풀 설정, 마이그레이션 연결의 `statement_timeout` 0과 `lock_timeout` 3초, 잠금 재시도, DB에 닿지 않을 때의 연결 실패 경로.

다음 후보로 넘김: 노드·네트워크 유실 감지(`tcp_keepalives_idle`·`_interval`·`_count`, RDS 기본값 확인).

## 완료 기준

- [x] 위 통합 테스트(실제 PostgreSQL) 통과
- [x] 변이 5개가 모두 실패한다: 간격 0, 간격 30초, options 빠짐, 앱 풀에만 설정, 앱 풀에도 설정
- [x] bff 전체 테스트(PG+Redis), typecheck, biome 통과
- [ ] PR CI 통과(postgres:16에서 새 테스트가 skip 없이 돈다)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-15: 아키텍처 설계(49회차)와 실측.
- 2026-12-15: 구현. 설계 초안에 앱 풀 0·마이그레이션 1s `show` 고정, 죽이기 전 다른 세션이 잠금을 못 잡는지 확인, 문서 범위(프로세스가 끝나는 경우)를 보탰다.
  `postgres.test.ts` 6 pass / 0 fail(5회 반복). 변이 5개(`bun test src/platform/db/postgres.test.ts`): 간격 0 2 fail, 간격 30초 2 fail, options 빠짐 2 fail,
  앱 풀에만 설정 3 fail, 앱 풀에도 설정 1 fail. DB에 닿지 않을 때 바꾸기 전과 같은 `ECONNREFUSED`를 확인했다.
  bff 전체 660 pass / 0 skip / 0 fail(PG 16 + Redis, `scripts/ci/bff-test-no-skip.sh`), `tsc --noEmit`·biome 통과.
  postgres:16 이미지는 이 환경에서 Docker Hub 요청 제한으로 받지 못해 CI에서 확인한다.
- 2026-12-15: #188 리뷰 반영. 세션 종료 순서 때문에 잠금을 잡은 순간 문장이 아직 보이는 경주(리뷰 실측 60회 중 17회)를 두 조건을 함께 기다리는 판정으로 고쳤다.
  자식이 자기 백엔드 pid를 알려 주고, 테스트는 그 pid로만 찾고 끝에서 `pg_terminate_backend`로 정리한다. 서버는 끊김을 보면 세션을 끝내므로(`tcop/postgres.c` `ProcessInterrupts`, "connection to client lost")
  `postgres.ts` 주석·`db-migrations.md`·이 문서의 "문장을 끊고"를 "세션을 끝내"로 고쳤다.
