# T169 — 베이스 이미지를 태그와 다이제스트로 고정한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`apps/*/Dockerfile`의 베이스 이미지 4곳이 태그만 적는다: `oven/bun:1.4.5`(bff install, web build), `oven/bun:1.4.5-slim`(bff runtime),
`node:24.24.0-slim`(web runtime). 태그는 같은 이름으로 다시 올릴 수 있어(게시자 계정 탈취 포함), 같은 태그에 다른 내용이 올라와도
빌드는 모른 채 그 내용을 받는다.

- `node:24.24.0-slim`은 실제로 같은 태그가 다시 올라온다: Docker Hub API `last_updated` 2026-12-09, Node 24.24.0 릴리스는 2026-12-07.
  지금은 그 재빌드가 이미지를 다시 빌드하는 시점에 우연히 섞인다.
- `scripts/ci/check-dockerfile-base-images.sh`(T167)는 이미지에 변수(`$`)가 없는지만 보고, 다이제스트는 보지 않는다.
- `scripts/ci/check-bun-version.sh`(T164)는 `oven/bun:` 뒤 공백 전까지를 태그로 읽어 `1.4.5@sha256:…`를 버전 불일치로 거부한다
  (T167 문서의 기각한 대안: "다이제스트 고정(`check-bun-version.sh`가
  `1.4.5@sha256:…`를 거부해 그 검사도 함께 고쳐야 하므로 별도 작업)").

## 작업 내용

- `apps/bff/Dockerfile`, `apps/web/Dockerfile`: `FROM` 4줄을 `이미지:태그@sha256:<index 다이제스트>`로 적는다.
  다이제스트는 멀티 아키텍처 index(amd64·arm64 포함)의 값이고, 2026-12-13 10:19 UTC에 Docker Hub API `digest`, 레지스트리
  `docker-content-digest` 헤더, 받은 index 본문의 sha256 셋이 같음을 확인했다. 태그도 이미지 내용도 지금과 같다.
  - `oven/bun:1.4.5` `sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18`
  - `oven/bun:1.4.5-slim` `sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643`
  - `node:24.24.0-slim` `sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8`
- `scripts/ci/check-bun-version.sh`: 태그를 `@` 앞까지만 읽는다(`oven/bun:([^@[:space:]]+)`).
- `scripts/ci/check-dockerfile-base-images.sh`: 규칙을 하나로 바꾼다. `FROM` 줄의 이미지(`--` 플래그를 건너뛴 첫 단어)가
  당겨오지 않는 이름(`scratch`, 같은 파일에서 앞서 `AS`로 선언한 스테이지 이름, 대소문자 무시)이 아니면,
  리터럴 `이미지:태그@sha256:<64자 16진수>`여야 한다. 당겨오지 않는 이름은 파일마다 `scratch`로 시작하는 목록 하나에 모은다.
  - 변수(`$`)는 이 형식에 맞지 않으므로 T167의 검사를 포함한다. 태그 없이 다이제스트만 적은 이미지도 실패한다(Dependabot이 버전을 읽지 못한다).
  - 당겨오지 않는 이름을 빼는 근거: 레지스트리에서 당겨오는 이미지가 아니라 다이제스트로 고정할 수 없다. 지금 쓰는 곳은 없지만,
    빼지 않으면 T167 검사에서 통과하던 `FROM scratch`와 `FROM <앞 스테이지>`가 새 규칙에서 막힌다.
    - `scratch`: Docker 공식 문서 Base images "Create a minimal base image using scratch" — 예약된 최소 이미지이고, 당겨오거나 실행하거나
      그 이름으로 태그할 수 없다.
    - 스테이지 이름: Dockerfile reference `FROM` — `AS name`으로 붙인 이름은 뒤의 `FROM <name>`과 `COPY --from=<name>`에서 앞 스테이지를 가리킨다.
  - `test.yml` 단계 이름("Dockerfile base images (Dependabot)")과 위치는 그대로다.
- 근거
  - Docker 공식 Build best practices "Pin base image versions": 태그는 바뀔 수 있고, `FROM alpine:3.21@sha256:…`처럼 다이제스트로
    고정하며, Dependabot이 베이스 이미지의 태그와 다이제스트를 갱신하는 PR을 올린다. 다이제스트 고정으로 자동 보안 갱신을 잃는 절충도 같은 절에 있다.
  - dependabot-core docker(0.408.0): `file_parser.rb`의 `FROM_LINE`이 태그와 `@sha256:` 다이제스트를 함께 읽는다.
    `update_checker.rb`는 태그와 다이제스트가 모두 있으면 새 태그의 다이제스트로 함께 바꾸고(`resolved_digest_for`), 태그가 그대로여도
    다이제스트가 바뀌면 PR을 연다(`digest_requirement_up_to_date?`). → 같은 태그 재빌드(OS 패치)가 PR로 보이고, 머지하면 `images.yml`
    (`apps/bff/**`, `apps/web/**` paths)이 이미지를 다시 빌드한다. T167의 node 메이저 `ignore`는 태그 버전으로 판단하므로 그대로 동작한다.

기각한 대안: 태그 없이 다이제스트만 적기(Dependabot과 `check-bun-version.sh`가 버전을 읽지 못한다).

바뀌지 않는 것: 이미지 내용(같은 다이제스트), 태그 버전, `.github/dependabot.yml`, `test.yml`, `images.yml`, `docker-compose`(개발용), 앱 코드, 화면.

## 확인 못 한 것

- 이 환경에 Docker 데몬이 없어 실제 이미지 빌드는 하지 못했다(PR에서도 `images.yml`은 돌지 않는다). 형식은 Docker 문서의 예와 같다.
- Dependabot이 다이제스트 PR을 실제로 여는지는 머지 뒤 첫 주간 실행에서 보인다. dependabot-core에는 같은 태그 다이제스트 PR을 끄는
  실험 플래그(`docker_digest_only_update_suppression`)가 있고, 이 값은 GitHub 쪽 설정이라 확인할 수 없다.

## 완료 기준

- [x] `apps/*/Dockerfile`의 `FROM` 4곳이 `태그@sha256:다이제스트`이고, 다이제스트가 지금 태그가 가리키는 index와 같다
- [x] 두 검사가 지금 저장소에서 통과하고, 변이에서 기대대로 실패·통과한다
- [ ] PR CI 통과(checks 잡의 "Bun version", "Dockerfile base images (Dependabot)" 단계)
- [ ] 머지 뒤 Dependabot docker가 다이제스트 갱신 PR을 올린다

## 대화 기록

> **사용자**: 회차 하나만 더 진행햐보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(45회차). Docker Build best practices, Dockerfile reference `FROM`, dependabot-core docker 파서·update_checker,
  Docker Hub 태그 다이제스트를 확인했다.
- 2026-12-13: 구현. 다이제스트 3개를 다시 확인했다(위 작업 내용, 10:19 UTC). 검증: `check-dockerfile-base-images.sh` exit 0
  ("4곳이 모두 태그와 다이제스트로 고정"), `check-bun-version.sh` exit 0(3곳). 임시 폴더 복사본에 변이를 하나씩 넣어 18가지를 돌렸다(`T169-mutations.sh`).
  기준 2개, `--platform=$BUILDPLATFORM` 뒤 고정 이미지, 앞 스테이지 재사용(대소문자 같음·다름), `tag@digest`의 bun 검사는 exit 0.
  다이제스트 제거(web runtime·bff install·bff runtime 각각 한 줄만), 태그 없는 다이제스트, 짧은 다이제스트, 한 글자 긴 다이제스트,
  변수 이미지+다이제스트, `--platform` 뒤 미고정, 소문자 `from` 미고정, 아직 선언하지 않은 스테이지 이름, 다이제스트 붙은 bun 버전 불일치,
  `check-bun-version.sh`를 옛 정규식으로 되돌림은 exit 1.
- 2026-12-13: 리뷰 반영. 배경의 T167 인용을 원문 그대로 고쳤다. `FROM scratch`가 T167 검사에서는 통과하는데 새 규칙에서 막히던 것을,
  스테이지 이름과 같은 근거로 당겨오지 않는 이름 목록의 시작 값에 넣어 고쳤다(변수 `stages` → `unpulled`). 변이 2가지를 더했다:
  `FROM scratch AS out` exit 0, 같은 입력에 목록 시작 값에서 `scratch`를 뺀 검사 exit 1. 20가지 모두 기대대로다.
