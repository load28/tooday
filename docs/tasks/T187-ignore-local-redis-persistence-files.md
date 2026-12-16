# T187 — 로컬 redis-server 부산물이 커밋되지 않게 무시 목록에 넣는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

저장소 안에서 redis-server를 설정 파일 없이 띄우면 실행한 디렉토리에 RDB 스냅샷과 AOF를 쓴다.
이 파일에는 세션·리프레시 토큰 키가 그대로 담긴다. 53회차에 T185 PR에 `dump.rdb`(테스트 세션·refresh 키)가 실제로 커밋됐다.
사람의 주의(`git add -A` 금지)가 아니라 무시 목록으로 막는다.

근거:
- git 문서 gitignore: "specifies intentionally untracked files that Git should ignore".
  슬래시가 없는 패턴은 모든 깊이에서 맞고, 끝 슬래시는 디렉토리만 맞는다.
- Redis 지속성 문서와 redis.conf: RDB는 `dbfilename dump.rdb`, 7.0+ AOF는 `appenddirname appendonlydir` 안에
  `appendfilename appendonly.aof`를 이름 앞부분으로 하는 base(`.base.rdb` 또는 `.base.aof`)·incr(`.incr.aof`)·manifest 파일을 쓴다.
  7.0 전에는 `appendonly.aof` 단일 파일이다. 설정 파일 없이 띄우면 `dir`은 실행 디렉토리다(아래 확인 3에서 `config get dir`로 실측).
- 저장·재작성 중에는 임시 파일을 실행 디렉토리(`appendonlydir` 밖)에 쓴 뒤 이름을 바꾼다. redis-server 7.0.15 실행 파일의 이름 형식
  (`strings /usr/bin/redis-server`): `temp-%d.rdb`(BGSAVE·SAVE, pid), `temp-%d.%ld.rdb`(복제본이 받는 RDB, 시각·pid),
  `temp-rewriteaof-%d.aof`·`temp-rewriteaof-bg-%d.aof`(AOF 재작성, pid). 그래서 이름 하나(`dump.rdb`·`appendonly.aof`)가 아니라 확장자로 막는다.

main 2178b03 기준 저장소에 추적 중인 `.rdb`·`.aof`·`appendonlydir` 경로는 없다(`git ls-files | grep -Ei '\.(rdb|aof)$|appendonlydir'` 빈 출력).

## 작업 내용

`.gitignore`의 "로컬 데이터" 묶음 뒤에 세 줄을 넣는다.

```
# 로컬 redis-server 부산물 — 실행한 디렉토리에 세션 키가 든 스냅샷·AOF를 쓴다(T187)
*.rdb
*.aof
appendonlydir/
```

- `*.rdb`: `dump.rdb`, 저장 중 임시 `temp-<pid>.rdb`, 복제본 임시 `temp-<시각>.<pid>.rdb`, AOF 안의 `*.base.rdb`.
- `*.aof`: 7.0 전 단일 AOF, 7.0+ AOF 재작성 임시 `temp-rewriteaof-<pid>.aof`·`temp-rewriteaof-bg-<pid>.aof`(실행 디렉토리), 디렉토리 안 `*.incr.aof`.
  7.0+에서 이 줄이 실행 디렉토리에서 막는 파일은 재작성 임시 파일뿐이다.
- `appendonlydir/`: 7.0+ AOF 디렉토리 전체(확장자가 없는 manifest 포함). 하위 디렉토리에서 띄워도 맞도록 앞에 슬래시를 붙이지 않는다.

바뀌지 않는 것: 지금 추적 중인 파일은 하나도 새로 무시되지 않는다(확인 2). docker compose의 Redis는 볼륨에 쓰므로 README·compose는 그대로다.

기각한 안:
- `dump.rdb`·`appendonly.aof`·`/appendonlydir/`처럼 이름·위치를 좁히기: 임시 RDB, AOF 재작성 임시 파일, 하위 디렉토리 실행을 놓친다(변이 M4·M6·M5).
- `!` 예외를 미리 두기: 정당한 `.rdb`·`.aof` 파일이 없다. 픽스처가 필요해지면 그때 경로를 따로 정한다.
- 같은 패턴을 다시 나열하는 CI 검사: 무시 목록 자체가 선언이라 검사는 그 복사본이 된다. 규칙이 지워지면 PR diff에 보인다.

## 완료 기준

- [x] 확인 1: 부산물 경로가 모두 새 규칙(줄 번호)으로 무시된다
- [x] 확인 2: 추적 중인 파일이 새로 무시되지 않는다
- [x] 확인 3: 실제 redis-server를 저장소 루트와 `apps/bff`에서 띄워도 `git status --porcelain`에 부산물이 나오지 않는다
- [x] 확인 4: AOF 재작성 중 실행 디렉토리의 임시 파일도 무시된다
- [x] 변이 6개가 모두 드러난다

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(54회차). 개발 설계 동의.
- 2026-12-16: 구현과 확인. 결과는 아래 출력 그대로다.

### 확인 1 — 부산물 경로

```
$ git check-ignore -v dump.rdb apps/bff/dump.rdb temp-1234.rdb appendonly.aof temp-rewriteaof-1234.aof appendonlydir/appendonly.aof.1.base.rdb appendonlydir/appendonly.aof.manifest apps/bff/appendonlydir/appendonly.aof.1.incr.aof
.gitignore:25:*.rdb	dump.rdb
.gitignore:25:*.rdb	apps/bff/dump.rdb
.gitignore:25:*.rdb	temp-1234.rdb
.gitignore:26:*.aof	appendonly.aof
.gitignore:26:*.aof	temp-rewriteaof-1234.aof
.gitignore:27:appendonlydir/	appendonlydir/appendonly.aof.1.base.rdb
.gitignore:27:appendonlydir/	appendonlydir/appendonly.aof.manifest
.gitignore:27:appendonlydir/	apps/bff/appendonlydir/appendonly.aof.1.incr.aof
exit 0
```

### 확인 2 — 바꾸지 않을 쪽(추적 중인 파일)

```
$ git ls-files -ci --exclude-standard
(빈 출력)
exit 0
$ git check-ignore -v apps/bff/src/index.ts
exit 1
```

### 확인 3 — 실제 redis-server 7.0.15

저장소 루트와 `apps/bff`에서 각각 설정 파일 없이 `redis-server --port 16399 --appendonly yes --daemonize yes --save ""`로 띄우고,
키 하나를 쓰고 `save` 후 `shutdown`했다.

```
dir          /home/user/tooday            (apps/bff에서는 /home/user/tooday/apps/bff)
appenddirname appendonlydir
dbfilename   dump.rdb

생긴 파일:
./dump.rdb
./appendonlydir/appendonly.aof.manifest
./appendonlydir/appendonly.aof.1.base.rdb
./appendonlydir/appendonly.aof.1.incr.aof
./apps/bff/dump.rdb
./apps/bff/appendonlydir/appendonly.aof.manifest
./apps/bff/appendonlydir/appendonly.aof.1.base.rdb
./apps/bff/appendonlydir/appendonly.aof.1.incr.aof

$ git status --porcelain
 M .gitignore
$ git status --porcelain --ignored | grep -Ei 'rdb|aof|appendonly'
!! appendonlydir/
!! apps/bff/appendonlydir/
!! apps/bff/dump.rdb
!! dump.rdb
```

같은 파일을 둔 채 `.gitignore`만 변경 전(HEAD)으로 돌리면 `?? appendonlydir/`, `?? apps/bff/appendonlydir/`, `?? apps/bff/dump.rdb`, `?? dump.rdb`가 드러난다.
확인 뒤 만든 파일을 모두 지우고 `git status --porcelain --ignored`에 남은 부산물이 없음을 확인했다.

### 변이

`.gitignore`를 하나씩 바꾸고, 확인 1의 경로 목록(`apps/bff/appendonlydir/appendonly.aof.manifest` 추가)과 확인 3의 실제 파일로 확인했다.

| 변이 | 드러난 경로(check-ignore 미일치) | `git status` 새 `??` |
| --- | --- | --- |
| M1 `*.rdb` 삭제 | `dump.rdb`, `apps/bff/dump.rdb`, `temp-1234.rdb` | `dump.rdb`, `apps/bff/dump.rdb` |
| M2 `*.aof` 삭제 | `appendonly.aof`, `temp-rewriteaof-1234.aof` | 없음(확인 3 시점에는 재작성 임시 파일이 없었다. 재작성 중에는 아래 확인 4처럼 드러난다) |
| M3 `appendonlydir/` 삭제 | `appendonlydir/appendonly.aof.manifest`, `apps/bff/appendonlydir/appendonly.aof.manifest` | `appendonlydir/`, `apps/bff/appendonlydir/` |
| M4 `*.rdb` → `dump.rdb` | `temp-1234.rdb` | 없음 |
| M5 `appendonlydir/` → `/appendonlydir/` | `apps/bff/appendonlydir/appendonly.aof.manifest` | `apps/bff/appendonlydir/` |
| M6 `*.aof` → `appendonly.aof` | `temp-rewriteaof-1234.aof` | 재작성 중 `temp-rewriteaof-2639.aof`(확인 4) |

여섯 변이 모두 하나 이상의 경로가 드러났다.

- 2026-12-16: 리뷰 반영(PR #198 리뷰). 7.0+도 AOF 재작성 중 실행 디렉토리에 `temp-rewriteaof-<pid>.aof`를 쓴다.
  M2의 이유("7.0+는 `.aof`를 디렉토리 안에만 쓴다")가 틀려 고쳤고, 배경·작업 내용의 임시 파일 이름을 실행 파일 문자열대로 적었다.
  확인 1에 `temp-rewriteaof-1234.aof`를 넣고 변이 M6(`*.aof` → `appendonly.aof`)을 더했다. 이 경로가 없을 때는 M6이 드러나지 않았다. `.gitignore` 변경 없음.

### 확인 4 — AOF 재작성 중 임시 파일 (리뷰 반영)

저장소 루트에서 `redis-server --port 16398 --appendonly yes --daemonize yes --save ""`, 키 2개,
`config set rdb-key-save-delay 3000000`(키마다 3초 지연)으로 재작성을 늦춘 뒤 `bgrewriteaof`, 1초 뒤 루트를 봤다.

```
-- 재작성 중 루트 파일
appendonlydir
temp-rewriteaof-2639.aof
$ git status --porcelain --ignored | grep -Ei 'rdb|aof|appendonly'
!! appendonlydir/
!! temp-rewriteaof-2639.aof
-- M6(*.aof → appendonly.aof)로 바꾼 .gitignore
$ git status --porcelain | grep '^??'
?? temp-rewriteaof-2639.aof
```

확인 뒤 `.gitignore`를 되돌리고 서버를 끄고 만든 파일을 지웠다. `git status --porcelain --ignored`에 남은 부산물이 없음을 확인했다.
