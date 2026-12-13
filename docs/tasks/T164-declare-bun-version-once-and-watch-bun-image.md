# T164 — Bun 버전을 package.json 한 곳에 두고 Dependabot이 Bun 베이스 이미지를 감시하게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

보안 검토(라이브러리 관점)에서 "런타임 감시 없음"이 지적됐다. BFF는 `Bun.serve`가 HTTP를 직접 해석하는데, Bun 새 버전(보안 수정 포함)을
알려 주는 장치가 없다.

- `bun audit`와 Dependabot `bun` 생태계는 npm 패키지만 본다. `.github/dependabot.yml`에 `docker` 생태계가 없다.
- Dockerfile의 `FROM oven/bun:${BUN_VERSION}`은 Dependabot이 읽지 못한다. dependabot-core(main)
  `docker/lib/dependabot/docker/file_parser.rb`의 `FROM_LINE` 정규식에서 태그는 `:[\w][\w.-]*`라 `${...}`가 태그로 잡히지 않는다.
  `shared_file_parser.rb`의 `version_from`은 태그와 다이제스트가 둘 다 없으면 nil을 돌려주고, 파서는 그 줄을 건너뛴다.
  (요청 이슈 dependabot-core #4597은 #2057의 중복으로 닫혔다.)
- Bun 버전 선언이 7곳이다: Dockerfile `ARG BUN_VERSION` 2곳, CI setup-bun `bun-version` 4곳(`test.yml` 2·`security.yml`·
  `deploy-pages.yml`), 루트 `package.json` `packageManager`. T163은 이 7곳을 손으로 맞췄고, 어긋나도 잡는 장치가 없다.

## 작업 내용

기준은 루트 `package.json`의 `packageManager: bun@1.4.5` 한 곳이다. Bun 버전은 1.4.5 그대로다.

- CI: setup-bun 4곳을 `bun-version: 1.4.5`에서 `bun-version-file: package.json`으로 바꾼다. setup-bun v2.2.0(고정 SHA
  `0c5077e…`)의 `action.yml`에 `bun-version-file` 입력이 있고, `src/utils.ts`의 `FILE_VERSION_READERS["package.json"]`은
  `packageManager.split("bun@")[1] ?? engines.bun`을 읽는다. 세 워크플로 모두 checkout 뒤에 setup-bun이 있다.
- Dockerfile: `ARG BUN_VERSION`을 지우고 `FROM`에 리터럴 태그를 쓴다. `apps/bff/Dockerfile`은 `oven/bun:1.4.5`(install)와
  `oven/bun:1.4.5-slim`(runtime), `apps/web/Dockerfile`은 `oven/bun:1.4.5`(build)다. web의 `ARG NODE_VERSION`과 node 이미지는 그대로다.
- Dependabot: `.github/dependabot.yml`에 `docker` 항목을 더한다. `directories: [/apps/bff, /apps/web]`, 주간 월요일 Asia/Seoul,
  `open-pull-requests-limit: 5`, `groups.oven-bun`(`patterns: [oven/bun]`, `group-by: dependency-name`). GitHub Docs의 Dependabot
  options reference에 따르면 `group-by: dependency-name`은 지정한 모든 디렉터리에 걸쳐 의존성마다 PR 하나를 연다. 그래서 두 Dockerfile의
  Bun 태그가 PR 하나로 함께 올라간다.
- 일치 검사: `scripts/ci/check-bun-version.sh`(새 파일)를 `test.yml` checks 잡의 setup-bun 바로 뒤 단계
  "Bun version (package.json · Dockerfile)"로 돌린다. 다음이면 실패한다.
  - `packageManager`가 `bun@X.Y.Z`(정확한 버전)가 아니다. setup-bun은 값이 없으면 경고만 하고 latest를 받으므로 이 검사가 잡을 멈춘다.
  - `apps/*/Dockerfile`의 `FROM … oven/bun` 줄(대소문자 무시)의 태그가 리터럴 `X.Y.Z` 또는 `X.Y.Z-변형`이 아니다.
  - `oven/bun` 줄을 하나도 찾지 못했다(아무것도 보지 않은 검사가 통과하지 않게).
- 문서: `docs/security/incident-response.md` 3절의 "CI와 같은 bun 버전" 위치를 `.github/workflows`의 `bun-version`에서
  루트 `package.json`의 `packageManager`로 고친다.

Dependabot의 Bun 업데이트 흐름: Dependabot PR은 두 Dockerfile의 태그만 올리므로 이 검사가 실패한다. 같은 PR에
`package.json` `packageManager` 한 줄을 올려 맞춘 뒤 CI가 초록일 때 머지한다. CI가 테스트한 Bun과 운영 이미지의 Bun이 같게 하려는
의도된 정지점이다.

기각한 대안: Dockerfile `ARG`를 두고 Dependabot을 쓰기(Dependabot이 `${...}` 태그를 읽지 못한다).

바뀌지 않는 것: Bun 버전(1.4.5), 앱 코드, `bun.lock`, `images.yml`(Dockerfile 변경은 이미 paths `apps/bff/**`·`apps/web/**`로 이미지 빌드
대상), node 이미지, setup-bun 액션 SHA, 기존 `bun`·`github-actions` Dependabot 항목.

## 확인 못 한 것

- Dependabot이 이 설정으로 실제 PR을 여는지는 머지 뒤 첫 주간 실행(또는 Insights → Dependency graph → Dependabot)에서만 보인다.
- Dependabot `bun` 생태계가 `packageManager`를 올리는지는 공식 문서에서 찾지 못했다. 올리든 안 올리든 검사가 둘을 같게 강제하므로
  설계는 그것에 기대지 않는다.
- Docker 이미지 빌드는 PR에서 돌지 않는다(`images.yml`은 main push만). 머지 뒤 images 워크플로가 리터럴 태그로 빌드하는지 확인한다.

## 완료 기준

- [x] Bun 버전 선언이 `package.json` `packageManager` 한 곳이고, CI는 그 값을 읽고, Dockerfile 태그는 검사가 같게 강제한다
- [x] 검사 스크립트가 지금 저장소에서 통과하고, 변이 11개에서 실패, 함께 올린 경우 2개에서 통과한다
- [x] YAML 4개 파싱, `biome check` 통과
- [ ] PR CI 통과(checks 잡에서 검사 단계 통과, setup-bun이 1.4.5 설치)
- [ ] 머지 뒤 images 워크플로 성공, Dependabot docker 항목이 Dependency graph에 보임

## 대화 기록

> **사용자**: 지금 조사한 내용도 회차 후보에 두자
>
> [중략]
>
> **사용자**: 회차를 2개만 더 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(43회차). dependabot-core docker 파서, setup-bun v2.2.0 소스, GitHub Docs Dependabot options reference를 확인했다.
- 2026-12-13: 구현. setup-bun 고정 SHA의 `action.yml`·`src/utils.ts`를 다시 확인했다. 검증: 검사 스크립트 지금 저장소에서 exit 0
  ("Bun 1.4.5 … 3곳이 같다"). 변이를 하나씩 넣어(각각 실제로 파일이 바뀌는지 함께 확인) bff install 태그만·bff runtime slim만·web build만·
  `packageManager`만 1.4.6, `ARG`+`${BUN_VERSION}` 되돌림, `bun@^1.4.5`, `packageManager` 삭제, `docker.io/oven/bun:` 접두사, `1.4.50`,
  소문자 `from`+다른 버전, `oven/bun` 줄 없음 11개 모두 exit 1. 넷 다 1.4.6으로 함께 올림, 소문자 `from` 같은 버전 2개는 exit 0.
  YAML 4개 파싱, `biome check` 통과.
