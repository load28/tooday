# T166 — 공개된 지 3일이 안 된 npm 버전을 설치하지 않게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

보안 검토(라이브러리 관점)에서 "bunfig minimumReleaseAge 없음"이 지적됐다.

- 루트 `bunfig.toml`의 `[install]`에는 `linker = "isolated"`만 있다. `install.minimumReleaseAge`가 없으면(기본 null) 레지스트리에 방금 올라온
  버전도 바로 해석된다.
- 계정 탈취형 공급망 공격은 악성 버전을 올린 뒤 몇 시간~며칠 안에 발견·삭제되는 경우가 많다. 그 사이 사람·AI 세션이 `bun add`,
  `bun update`, `overrides` 변경을 하면 악성 버전이 `bun.lock`에 들어오고, main 머지가 곧 운영 배포라 그대로 운영까지 간다.
- Dependabot 버전 업데이트는 이미 기본 3일 쿨다운을 둔다(GitHub Docs Dependabot options reference "cooldown": 설정하지 않아도 3일,
  version updates에만 적용). 사람·AI 세션의 설치 경로에만 같은 창이 없다.

## 작업 내용

- 루트 `bunfig.toml` `[install]`에 `minimumReleaseAge = 259200`(3일, 초 단위)을 더한다.
  - 공식 bunfig 문서(bun.com/docs/runtime/bunfig)는 값을 "minimum age (in seconds)"로 정의하고 예시도 259200이다(기본 null, 꺼짐). `"3d"` 같은 단위 문자열은 CLI 문서에만 있어 쓰지 않는다.
  - 공식 `bun install` 문서: 직접·전이 의존성 모두에 적용되고, 이미 `bun.lock`에 있는 버전은 그대로 둔다. 예외는
    `minimumReleaseAgeExcludes`와 CLI 플래그 `--minimum-release-age`다.
  - 3일은 Dependabot 기본 쿨다운과 같은 창이다. 사람·봇 경로의 기준을 하나로 맞춘다.
- `docs/security/incident-response.md` 3절 "패치"에 한 항목을 더한다: 3일 제한이 있고 정확한 버전도 막히며, 3일 안에 나온 패치는 그 설치에만
  `--minimum-release-age 0`을 붙인다. Dependabot PR은 이 제한을 받지 않는다.

Dependabot과의 관계: dependabot-bun(0.408.0) `lib/dependabot/bun/file_fetcher.rb`의 `fetch_files`는 `package.json`, `.npmrc`, `bun.lock`,
워크스페이스 `package.json`만 가져오고 `bunfig.toml`은 읽지 않는다. 그래서 Dependabot 버전·보안 PR은 이 제한을 받지 않는다. 보안 업데이트는
쿨다운도 없어 긴급 패치 경로가 그대로 남는다.

기각한 대안:

- 사고마다 `minimumReleaseAgeExcludes`에 패키지를 더하기: 설정 파일에 사고별 예외가 쌓인다. 그 설치 한 번에만 CLI 플래그를 쓴다.
- 7일 등 더 긴 값: Dependabot 창(3일)과 달라 사람·봇 경로의 기준이 갈린다.
- `dependabot.yml`에 `cooldown` 명시: 기본값이 이미 3일이다.

바뀌지 않는 것: `bun.lock`, `package.json`, CI·Docker 설치(모두 `--frozen-lockfile`이라 해석을 하지 않고, Docker는 `bunfig.toml`을 복사하지도
않는다), Dependabot, 앱 코드, 화면.

자동 테스트는 두지 않는다. 레지스트리 공개 시각에 기대는 설정이라 CI에 넣으면 날짜에 따라 결과가 흔들린다. 대신 아래 작업 로그에 실측을 남긴다.

## 완료 기준

- [x] `bun install --frozen-lockfile`이 그대로 통과하고 `bun.lock`이 바뀌지 않는다
- [x] 3일 안에 나온 버전을 `bun update`가 받지 않고, 정확한 버전 지정도 막히며, `--minimum-release-age 0`이면 받는다
- [x] 워크스페이스 안에서 실행해도 루트 설정이 적용된다
- [x] 변이(줄 삭제, 값 0, `[install]` 밖) 3개에서 새 버전이 들어온다
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 지금 조사한 내용도 회차 후보에 두자
>
> [중략]
>
> **사용자**: 주간사용량 80프로까지 회차를 진행하저

## 작업 로그

- 2026-12-13: 아키텍처 설계(44회차). 공식 bunfig·`bun install` 문서, GitHub Docs Dependabot cooldown, dependabot-bun 0.408.0 file_fetcher를 확인했다.
- 2026-12-13: 구현과 실측. Bun 1.4.5(npm `@oven/bun-linux-x64@1.4.5`), 2026-12-13 07:33 UTC, 임시 worktree에서. 대상 `@types/node`:
  `bun.lock` 26.6.11, 26.6.12는 2026-12-10 11:38 UTC 공개(`npm view @types/node time`).
  - G0 `bun install --frozen-lockfile` exit 0, `bun.lock` 변화 없음.
  - G1 `bun update @types/node` → 26.6.11 유지.
  - G2 `bun add -d @types/node@26.6.12` → `No version matching "26.6.12" found for specifier "@types/node" (blocked by minimum-release-age: 259200 seconds)`.
    공식 문서의 "exact version request skips"와 달리 정확한 버전도 막혀, 문서 항목은 실측대로 적었다.
  - G3 `bun update @types/node --minimum-release-age 0` → 26.6.12.
  - W1 `apps/web` 안에서 `bun update @types/node` → 26.6.11 유지(루트 설정 적용).
  - 변이: M1 `minimumReleaseAge` 줄 삭제 → 26.6.12, M2 값 0 → 26.6.12, M3 `[install]` 밖 최상위에 둠 → 26.6.12. 셋 다 게이트가 사라짐을 확인했다.
