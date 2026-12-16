# T178 — 사라진 클라이언트를 서버가 약 60초 뒤 끊어 잠금을 푼다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

- 클라이언트가 연결을 닫는 패킷 없이 사라지면(노드·네트워크 유실) 서버는 그 세션을 OS TCP keepalive 기본값까지 살려 둔다.
  Linux 기본값은 7200초 조용하면 75초 간격 9번이라 2시간이 넘는다. RDS 기본 파라미터 그룹은 300/30/2(6분)이고 `tcp_user_timeout`은 0(OS 기본, 재전송 한도 약 15분)이다.
  terraform 파라미터 그룹은 `rds.force_ssl`만 바꾼다.
- 그동안 세션이 쥔 잠금이 남는다: 주기 작업의 세션 advisory 잠금(`apps/bff/src/platform/db/job-lock.ts` `withJobLock`), 마이그레이션 잠금, 트랜잭션 잠금.
  `job-lock.ts` JSDoc의 "연결이 끊기거나 프로세스가 죽으면 PostgreSQL이 잠금을 자동으로 푼다 — 남는 잠금이 없다"는 이 경우를 덮지 못한다.
- T177은 실행기 프로세스가 끝나 커널이 연결을 닫는 경우만 다뤘고, 닫는 패킷이 없는 경우를 다음 후보로 넘겼다(`db-migrations.md`).
- 아키텍처 실측(50회차, PG 16, iptables로 서버↔클라이언트 포트 양방향 DROP, 150초 관찰):
  - 놀던 연결: 기본값은 150초 안에 안 풀림, 아래 네 설정이면 60.7초에 세션이 사라지고 잠금이 풀림.
  - 서버가 응답을 보내는 중: keepalive만으로는 안 풀림(보낸 데이터가 남아 keepalive가 돌지 않음), `tcp_user_timeout`을 더하면 60.8초.
  - 문장이 도는 중: keepalive와 `tcp_user_timeout`만으로는 안 풀림(서버가 소켓을 보지 않음), T177의 `client_connection_check_interval`과 함께면 62.8초.

## 작업 내용

1. `postgres.ts`: `DEAD_CLIENT_DETECTION`(`tcp_keepalives_idle` 30, `tcp_keepalives_interval` 10, `tcp_keepalives_count` 3, `tcp_user_timeout` 60000)을
   `buildPoolConfig`가 모든 풀의 연결 시작 파라미터(`options: -c ...`)로 싣는다. 세션마다 서버가 자기 소켓에 건다.
   네 설정 모두 context가 user라 어느 역할로든 세션에서 설정할 수 있어 인프라 설정은 바꾸지 않는다. 유닉스 소켓 연결에서는 서버가 무시한다.
   마이그레이션 연결은 `settings`로 `client_connection_check_interval` 1000을 더한다(덮어쓰지 않고 합친다).
2. `postgres.test.ts`: `buildPoolConfig`의 options 문자열, 요청 풀과 마이그레이션 연결 모두 `pg_settings`의 네 값을 고정한다.
   요청 풀 끊김 확인 0, 마이그레이션 1s 고정은 그대로 둔다. 실제 유실 재현은 root와 iptables가 필요해 CI 테스트로 두지 않는다. 실측 방법과 결과는 아래 작업 로그와 50회차 아키텍처 기록에 남긴다.
3. `job-lock.ts` JSDoc과 `docs/conventions/db-migrations.md`의 범위 문장을 실제 동작에 맞춘다.

값 근거: 60초는 짧은 네트워크 흔들림은 견디고(3번 연속 무응답), 마이그레이션 Job 기한 900초·backoffLimit 3 안에서 다음 시도가 잠금을 이어받는 값이다.
AWS 문서는 이 값들을 함께 조정하라고 권한다.
근거 문서: PostgreSQL Connection Settings(`tcp_keepalives_*`, `tcp_user_timeout`, `client_connection_check_interval`의 "it may also be necessary to adjust the TCP keepalive settings"),
AWS RDS "Dead connection handling in PostgreSQL", Linux tcp(7) `TCP_USER_TIMEOUT`("when used with the TCP keepalive (SO_KEEPALIVE) option, TCP_USER_TIMEOUT will override keepalive to determine when to close a connection due to keepalive failure").

바뀌지 않는 것: 타임아웃 값, 잠금 직렬화, DB에 닿지 않을 때의 연결 실패 경로(`ECONNREFUSED`), 요청 풀의 끊김 확인 0.

다음 후보로 넘김(G): 클라이언트 쪽 죽은 서버 감지. 요청 풀이 응답을 기다리는 중 DB 노드가 패킷 없이 사라지면 pg 클라이언트가 재전송 한도까지 기다린다. 같은 `postgres.ts`를 고친다.

## 완료 기준

- [x] 위 테스트 통과(실제 PostgreSQL)
- [x] 변이 7개가 모두 실패한다: uto 빠짐, count 빠짐, idle 7200, 합치기 대신 덮어쓰기, 요청 풀에만, 마이그레이션에만, 끊김 확인이 요청 풀로 샘
- [x] bff 전체 테스트(PG+Redis), typecheck, biome 통과
- [x] PR CI 통과(postgres:16에서 새 테스트가 skip 없이 돈다)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(50회차)와 실측.
- 2026-12-16: 구현. 설계 초안에서 테스트의 설정 이름 목록을 기대값 객체에서 꺼내 한 곳에만 두었다.
  `postgres.test.ts` 7 pass / 0 fail(5회 반복). 변이 7개(`bun test src/platform/db/postgres.test.ts`): uto 빠짐 2 fail, count 빠짐 2 fail, idle 7200 2 fail,
  덮어쓰기 1 fail, 요청 풀에만 1 fail, 마이그레이션에만 2 fail, 끊김 확인이 요청 풀로 샘 2 fail.
  이 코드의 풀로 실측(iptables 양방향 DROP): 요청 풀이 잠금을 쥐고 놀던 세션 60.7초, 마이그레이션 연결이 `pg_sleep`을 돌던 세션 61.5초에 사라지고 다른 세션이 잠금을 잡았다.
  DB에 닿지 않을 때 바꾸기 전과 같은 `ECONNREFUSED`를 확인했다. bff 전체 672 pass / 0 skip / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome·lint:deps 통과.
- 2026-12-16: #191 리뷰 반영(문서만). 리뷰 실측에서 요청 풀이 `pg_sleep(300)`을 돌던 중 사라지면 문장이 `statement_timeout`(10초)으로 끝난 뒤 오류 응답이 확인되지 않아 70.1초에 세션이 끝났다.
  그래서 `db-migrations.md`의 "문장이 도는 중이면 1초 안에 본다"를 마이그레이션 연결과 요청 풀로 나눠 적고, RDS 기본값 6분을 놀던 연결 기준으로 좁히고 응답을 보내던 연결의 약 15분을 함께 적었다.
  `job-lock.ts` JSDoc도 같은 범위로 고쳤다. 작업 내용 2번의 "실측 스크립트로 남긴다"는 저장소에 스크립트가 없어 실제로 남긴 곳(작업 로그, 50회차 아키텍처 기록)으로 고쳤다.
