# T391 — ws·semver 취약점으로 실패하는 Dependency audit 해소

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

`Security / Dependency audit`(`.github/workflows/security.yml`)가 코드와 무관하게 실패한다. main 8e49506에서 로컬(bun 1.4.5)로 돌린 값이다.

| `bun audit --prod --audit-level=` | 쓰는 곳 | 전 | 후 |
| --- | --- | --- | --- |
| `high` | PR, main 푸시 | 종료 1: ws 8.23.2 | 종료 0 |
| `moderate` | 주간, 수동 | 종료 1: ws 8.23.2, semver 6.3.1 | 종료 0 |

공지 내용. 셋 다 서비스 거부이고 가용성만 영향을 받는다.

| 공지 | 심각도 | 우리 버전이 드는 범위 | 원인 |
| --- | --- | --- | --- |
| [GHSA-8862-65x6-997w](https://github.com/websockets/ws/security/advisories/GHSA-8862-65x6-997w) | high, 7.5 | ws `>=8.0.0 <8.23.4` | `permessage-deflate`를 켰을 때, 풀린 크기가 상한을 넘어도 압축 풀기를 멈추지 않는다 |
| [GHSA-25qv-j4h4-x525](https://github.com/websockets/ws/security/advisories/GHSA-25qv-j4h4-x525) | high, 7.5 | ws `>=8.0.0 <8.23.4` | 잘게 나뉜 조각을 조각 수의 제곱에 비례하는 시간으로 처리한다 |
| [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6) | moderate, 6.2 | semver `>=6.0.0 <6.3.2` | 버전 범위 문자열에 `v`나 `=`가 길게 이어지면 길이의 제곱에 비례하는 시간이 든다 |

우리에게 닿는 길(`bun why`와 npm에 배포된 패키지의 코드로 봤다)

- **ws**: `@tanstack/devtools-event-bus@0.4.3`만 의존한다. web과 design-guide의 TanStack 개발 도구가 끌어오고 BFF에는 없다.
  - ws를 import하는 곳은 event-bus의 `server`뿐이고, 그것을 부르는 곳은 Vite 플러그인 `@tanstack/devtools-vite`의 `configureServer`다. 화면 쪽 `@tanstack/devtools`는 ws가 없는 `client`를 가져온다.
  - 이 플러그인은 `mode`가 `development`일 때만 붙고, 서버의 `start()`는 `NODE_ENV`가 `development`가 아니면 듣지 않는다. 그래서 운영의 웹 서버는 이 길로 외부 입력을 받지 않는다.
  - 개발 서버에서는 따로 지정하지 않으면 `localhost`에서 듣는다. `permessage-deflate`는 켜지 않으므로(ws 서버의 기본값이 꺼짐) 첫 공지의 조건에는 들지 않고, 둘째 공지의 조건에는 든다.
- **semver 6**: `@babel/core`와 `@babel/helper-compilation-targets`만 의존한다. web과 design-guide를 빌드할 때 쓰고 BFF에는 없다. 넘어가는 범위 문자열은 Babel과 그 플러그인이 적은 값이라, 사용자 입력이 닿는 길은 찾지 못했다.
  - 감사 출력에는 `dependency-cruiser > semver`도 나오지만, 잠긴 버전은 고친 버전인 7.8.6이다.

고치는 까닭은 T386과 같다. 검사가 모든 PR을 막고, 잠긴 버전이 취약 범위에 있다.

## 작업 내용

[docs/security/incident-response.md](../security/incident-response.md) 3절을 따른다. 바뀐 줄은 `package.json` 한 줄과 `bun.lock` 네 줄이다.

- 루트 `package.json`의 `overrides`에서 `ws`를 `^8.23.0`에서 `^8.23.4`(첫 고친 버전)로 올린다.
- semver는 잠긴 버전만 6.3.2로 올린다. Babel이 선언한 범위 `^6.3.1` 안이다.
- `bun.lock`은 패키지를 설치하지 않는 명령으로 맞춘다.
  ```sh
  bun install --lockfile-only
  bun update semver --lockfile-only
  ```
- ws 8.23.4는 2026-12-18, semver 6.3.2는 2026-11-02에 배포돼 `bunfig.toml`의 `minimumReleaseAge`(3일)를 넘겼다. `--minimum-release-age 0`을 쓰지 않는다.

기각한 대안

- `bun audit --ignore`나 검사 기준 낮추기: 취약한 버전이 그대로 남는다.
- semver를 `overrides`에 넣기: 이름 하나로 전체에 걸리므로 semver 7을 쓰는 dependency-cruiser까지 6으로 내려간다.
- hono도 함께 올리기: `low` 공지([GHSA-fchq-xxfc-3c5m](https://github.com/advisories/GHSA-fchq-xxfc-3c5m), AWS Lambda 어댑터)라 어느 검사도 막지 않는다. BFF가 실제로 쓰는 프레임워크라 확인할 것이 달라 따로 한다.

## 완료 기준

- [x] `bun audit --prod`가 `--audit-level=high`와 `moderate`에서 종료 코드 0(bun 1.4.5)
- [x] `bun.lock`에서 ws와 semver 6 말고 다른 패키지의 버전이 그대로
- [x] `bun.lock`의 무결성 해시가 npm 레지스트리의 값, 받은 파일로 계산한 값과 같다
- [x] `--minimum-release-age` 우회와 감사 예외 없음

설치, lint, typecheck, 테스트, 빌드는 PR의 CI로 본다.

## 대화 기록

> **사용자**: 2개 회차 더 진행하자.

## 작업 로그

- 2026-12-31: `overrides`와 `bun.lock`을 올렸다. 감사가 `high`와 `moderate`에서 종료 코드 1에서 0으로 바뀌었다. `bun.lock`의 패키지 553개 가운데 버전이 바뀐 것은 ws 하나와 semver 6 둘이다.
- 2026-12-31: npm에 배포된 두 버전을 받아 견줬다(Node 22.24.0, 한 번씩). ws는 1바이트 조각을 수신기의 버퍼에 직접 쌓고 처리 시간을 쟀다.

  | 입력 | 전 | 후 |
  | --- | --- | --- |
  | ws: 1바이트 조각 100,000개 | 787ms | 5ms |
  | ws: 1바이트 조각 400,000개 | 17,487ms | 11ms |
  | semver `validRange`: `v` 16,000자 | 348ms | 6ms |
  | semver `validRange`: `v` 32,000자 | 1,365ms | 1ms |
