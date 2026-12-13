# T167 — 웹 런타임 Node 이미지를 정확한 버전으로 적어 Dependabot이 감시하게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

웹 SSR 서버는 운영에서 Node로 돈다(`apps/web/Dockerfile` 머리 주석, T058). 그런데 그 Node 이미지를 아무도 감시하지 않는다.

- `apps/web/Dockerfile`이 `ARG NODE_VERSION=24`와 `FROM node:${NODE_VERSION}-slim AS runtime`으로 이미지를 적는다.
  Dependabot docker는 `${...}` 태그를 읽지 못한다(T164와 같은 근거: dependabot-core `docker/lib/dependabot/docker/file_parser.rb`의
  `FROM_LINE` 태그 정규식 `:[\w][\w.-]*`, 태그·다이제스트가 없으면 그 줄을 건너뛴다). T164가 추가한 docker 항목은 `oven/bun`만 보고 있다.
- 떠다니는 `24-slim` 태그는 이미지를 다시 빌드할 때만 바뀌고, 이미지는 `apps/web/**`가 바뀔 때만 빌드된다(`images.yml` paths).
  Node 보안 릴리스(예: 24.24.0, 2026-12-07, nodejs.org/dist/index.json `security: true`)를 알리는 것도 반영하는 것도 없다.

## 작업 내용

- `apps/web/Dockerfile`: `ARG NODE_VERSION=24`를 지우고 `FROM node:24.24.0-slim AS runtime`으로 적는다.
  Docker Hub API에서 `24-slim`과 `24.24.0-slim`의 다이제스트가 같다(`sha256:115c0283…d27b8`, 2026-12-09 갱신) → 지금 이미지와 같은 이미지다.
- `.github/dependabot.yml` docker 항목에 `ignore`(`dependency-name: node`, `update-types: [version-update:semver-major]`)를 더한다.
  Node 24 LTS 줄 안의 minor·patch만 PR로 받는다. 메이저(25·26)는 런타임 호환 검토가 필요한 별도 작업이다.
  - 근거: dependabot-docker `tag.rb`가 `24.24.0-slim`을 버전 24.24.0 + 접미사 `-slim`으로 나누고, 같은 접미사·형식 태그(25.x-slim 등)를 후보로 본다.
    dependabot-common `ignore_condition.rb`의 `versions_by_type`이 `ignored_major_versions`로 메이저를 거르고, update_checker의 `filter_ignored`가 후보에서 뺀다.
    GitHub Docs Dependabot options reference: `dependency-name`은 Docker면 저장소 전체 이름(`node`), `update-types` 값은 semver-major·minor·patch 셋.
- 재발 방지: `scripts/ci/check-dockerfile-base-images.sh`(새 파일)를 `test.yml` checks 잡의 "Bun version" 바로 다음 단계
  "Dockerfile base images (Dependabot)"로 돌린다. `apps/*/Dockerfile`의 `FROM` 줄(대소문자 무시, 들여쓰기 허용)마다 `--`로 시작하는
  플래그를 건너뛴 첫 단어(이미지)에 `$`가 있으면 실패한다. `FROM` 줄을 하나도 못 찾으면 실패한다(아무것도 보지 않은 검사가 통과하지 않게).
  `check-bun-version.sh`는 `oven/bun` 태그와 `packageManager`가 같은지만 보고, 이 검사는 모든 베이스 이미지를 변수(ARG)로 적지 않았는지 본다.

Dependabot의 Node 업데이트 흐름: 주간 실행에서 24 줄 minor·patch PR → CI 초록 후 머지 → `images.yml`이 웹 이미지 빌드 → 배포.

기각한 대안: `ARG`를 두고 다른 방식으로 알림 받기(Dependabot이 `${...}`를 읽지 못한다). 다이제스트 고정(`check-bun-version.sh`가
`1.4.5@sha256:…`를 거부해 그 검사도 함께 고쳐야 하므로 별도 작업).

바뀌지 않는 것: 웹 런타임 이미지 내용(같은 다이제스트), `oven/bun` 태그와 그 검사, `apps/bff/Dockerfile`, `images.yml`, 앱 코드, 화면.

## 확인 못 한 것

- Dependabot이 실제로 node PR을 여는지는 머지 뒤 첫 주간 실행(또는 Insights → Dependency graph → Dependabot)에서만 보인다.
- 이미지 빌드는 PR에서 돌지 않는다(`images.yml`은 main push만, 지금은 repo 변수 `AWS_IMAGE_PUSH_ROLE_ARN`이 없어 건너뛴다).

## 완료 기준

- [x] 웹 Dockerfile의 Node 이미지가 정확한 버전 리터럴이고, 지금 이미지와 다이제스트가 같다
- [x] Dependabot docker 항목이 node 메이저 업데이트를 무시한다
- [x] 검사 스크립트가 지금 저장소에서 통과하고, 변이 5개에서 실패, 통과해야 하는 변이 3개에서 통과한다
- [x] YAML 2개 파싱, `check-bun-version.sh` 그대로 통과
- [ ] PR CI 통과(checks 잡에서 새 검사 단계 통과)
- [ ] 머지 뒤 Dependabot docker가 node를 Dependency graph에 보임

## 대화 기록

> **사용자**: 주간사용량 80프로까지 회차를 진행하저

## 작업 로그

- 2026-12-13: 아키텍처 설계(44회차). dependabot-core docker 파서·tag.rb, dependabot-common ignore_condition.rb, GitHub Docs Dependabot options
  reference, Docker Hub 태그 다이제스트, nodejs.org dist index를 확인했다.
- 2026-12-13: 구현. Docker Hub API로 `24-slim`·`24.24.0-slim` 다이제스트가 같음(`sha256:115c0283…d27b8`)과 Node 24.24.0 `security: true`를
  다시 확인했다. 검증: 검사 스크립트 지금 저장소에서 exit 0("4곳이 모두 리터럴"), `check-bun-version.sh` exit 0(3곳).
  변이를 임시 폴더 복사본에 하나씩 넣어(`T167-mutations.sh`, 기준 포함 9가지) web `ARG`+`${NODE_VERSION}` 되돌림, bff `FROM ${IMAGE}`,
  소문자 `from`+변수, `--platform=linux/amd64` 뒤 이미지에 변수, `FROM` 줄 없음 5개는 exit 1. 기준, 플래그에만 변수(`--platform=$BUILDPLATFORM`),
  다이제스트 붙은 리터럴, 들여쓴 `FROM` 리터럴 4개는 exit 0. YAML 2개 파싱.
- 2026-12-13: 리뷰 반영. 검사 범위 문장을 실제 범위("변수(ARG)로 적지 않았는지")로 고쳤다. 들여쓴 `FROM`이나 태그 없는 이미지는 검사를 통과해도
  Dependabot이 건너뛰므로 "Dependabot에 보이는지"는 넓은 서술이었다. 검사 코드는 그대로다.
