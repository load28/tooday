# T173 — Redis 세션 폐기를 회전과 같은 Lua 함수로, 스크립트 한 번에 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

Redis 리프레시 어댑터(`apps/bff/src/modules/auth/adapters/redis.ts`)에 "세션 폐기" 규칙이 두 벌 있었다.

- 회전 스크립트(`ROTATE_SCRIPT`) 안의 Lua `revokeSession`: 재사용 탐지와 absolute 만료 때 쓴다. 스크립트 안이라 원자적이다.
- TS `revokeSession`: `revoke`(로그아웃)와 `revokeAllForUser`가 쓴다. `SMEMBERS session:<id>` → `DEL refresh:<hash>…` → `DEL session:<id>` 세 명령이라 원자적이지 않다.
  `SMEMBERS`와 `DEL` 사이에 회전이 끼어들면 그 회전이 만든 새 토큰 키는 지울 목록 밖이라 idle TTL까지 남는다(세션 키가 없어 회전·라이브니스에는 쓰이지 않는다, T171).

키 배치(`refresh:`·`session:` 접두사)를 바꾸면 두 곳을 같이 고쳐야 했다.
테스트는 폐기 뒤 토큰 키가 지워지는지를 보지 않았다. main에서 TS `revokeSession`의 토큰 `DEL`을 지운 변이가 adapters·app·multi-instance 테스트를 모두 통과했다(아키텍처 실측).

## 작업 내용

- `REVOKE_SESSION_LUA`(함수 `revokeSession(sessKey, tokenPrefix)`) 하나를 두고, 회전 스크립트와 새 `REVOKE_SESSION_SCRIPT`가 앞에 붙여 쓴다.
  회전 스크립트는 함수 정의 대신 이 상수를 붙이고 `revokeSession(sessKey, ARGV[8])`로 부른다.
- TS `revokeSession`은 `REVOKE_SESSION_SCRIPT.run(this.send, [세션 키], [TOKEN_PREFIX])` 한 줄이 된다. `send`는 회전과 같이 쓰는 필드로 둔다.
- `revoke`의 `GET`(토큰 → sessionId)과 `revokeAllForUser`(사용자 인덱스 읽기·읽은 id만 `SREM`, T051 D)는 그대로다.
  `GET`과 스크립트 사이에 회전이 끼어들어도 같은 세션에 토큰을 넣을 뿐이라, 스크립트의 `SMEMBERS`가 그 토큰까지 읽어 지운다.
- 왕복: `revoke` 4 → 2(`GET`, `EVALSHA`), `revokeAllForUser` N세션 2+3N → 2+N.
  회전 스크립트 원문이 바뀌어 SHA가 바뀌므로 배포 뒤 첫 실행은 `NOSCRIPT` → `EVAL` 폴백(`platform/redis/script.ts` 기존 경로)을 탄다.
- 테스트(`redis.test.ts`):
  - 명령 단위: 폐기는 `GET refresh:<hash>` 뒤 `EVALSHA` 하나만 보낸다.
  - 통합: 로그아웃(회전 뒤 새 토큰으로 폐기)과 재사용 탐지 뒤 `refresh:*` 키가 0개다.
  - T171의 "폐기가 세션의 토큰 목록을 읽은 뒤 회전이 끼어들어도 …"는 뺀다. 폐기가 스크립트 하나라 그 순서가 더는 생기지 않는다.
    그 테스트가 지키던 회전 스크립트의 세션 키 `EXISTS` 검사는 "세션 키가 없으면 그 세션에 남은 토큰으로 회전해도 세션이 되살아나지 않는다"로 직접 고정한다.

바뀌지 않는 것: 포트·SQL·메모리 어댑터, 회전 상태값·유예·absolute 규칙, 사용자 인덱스 처리, T171의 "회전된 옛 토큰으로 폐기해도 …"와 T168 테스트.
클러스터 모드 비활성 전제(스크립트가 KEYS 밖 키를 다룬다)는 회전 스크립트와 같다.

## 완료 기준

- [x] 변이마다 테스트가 실패한다: 폐기 Lua가 토큰 키를 안 지움, 세션 키를 안 지움, TS 옛 방식(여러 명령)으로 되돌림, 회전 `EXISTS` 검사 제거, 재사용 경로 접두사 틀림, 만료 경로 폐기 안 함
- [x] bff 전체 테스트(PG+Redis, skip 0), typecheck, biome 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 두 회차만 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(47회차). main에서 TS 폐기의 토큰 `DEL`을 지운 변이가 0 fail임을 확인했다.
- 2026-12-13: 구현. `redis.test.ts` 16 pass / 0 fail(5회 반복).
  변이 7개(원래 코드 포함, adapters·app·multi-instance): 원래 코드 153 pass 0 fail, 폐기 Lua 토큰 키 안 지움 2 fail, 세션 키 안 지움 6 fail,
  TS 옛 방식 1 fail, 회전 `EXISTS` 검사 제거 1 fail, 재사용 경로 접두사 틀림 1 fail, 만료 경로 폐기 안 함 1 fail.
  bff 전체 640 pass / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome 통과.
