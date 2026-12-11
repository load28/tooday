# T077 — ws 취약점(GHSA-37g9-w4hg-h9qr)으로 실패하는 Dependency audit 해소

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

main의 `Security / Dependency audit` CI(`bun audit --prod --audit-level=high`)가 실패한다.

```
ws  >=8.0.0 <8.23.0
  workspace:@tooday/design-guide › @tanstack/devtools-vite
  workspace:@tooday/design-guide › @tanstack/react-devtools
  high: ws: Memory exhaustion DoS via unbounded automatic pong responses - https://github.com/advisories/GHSA-37g9-w4hg-h9qr
```

`ws`는 `@tanstack/devtools-event-bus@0.4.3`의 전이 의존성(`"ws": "^8.18.3"`)이고, `bun.lock`이
`ws@8.21.0`으로 고정돼 있다. 경로상의 `@tanstack/devtools-vite@0.8.7`·`@tanstack/react-devtools@0.10.15`·
`@tanstack/devtools-event-bus@0.4.3`은 이미 npm 최신 버전이라 직접 의존성 업그레이드로는 해소되지 않는다.
선언 범위 `^8.18.3`은 패치 버전 8.23.x를 허용한다.

## 작업 내용

[docs/security/incident-response.md](../security/incident-response.md) 3절(전이 의존성은 루트
`package.json`의 `overrides`에 패치 버전 지정 후 `bun install`, CI와 같은 bun 버전 사용)을 따른다.

- 루트 `overrides`에 `"ws": "^8.23.0"`(첫 패치 버전)을 추가하고 bun 1.3.13으로 `bun install` 한다.
  `bun.lock`의 `ws`가 8.23.2로 바뀐다. 상위 패키지가 선언한 범위 안이라 호환성 변화가 없다.
- 기각: `bun update ws` — 루트에 `ws`를 직접 의존성으로 추가해 버린다. 권고 무시·허용 목록 추가는
  취약점을 남기므로 하지 않는다. `--prod` 범위에서 빼려고 design-guide의 의존성 분류를 옮기는 것도
  취약한 버전이 그대로 남으므로 하지 않는다.

## 완료 기준

- [x] `bun audit --prod --audit-level=high` 0건 (bun 1.3.13)
- [x] `bun run lint` / `bun run lint:deps` / `bun run typecheck` / 테스트 / `bun run build` 통과

## 대화 기록

> **Claude**: 1회차가 끝났습니다. 두 PR 모두 다른 에이전트 리뷰를 통과했고, 리뷰 코멘트를 달고 main에 머지했습니다. [중략] main에서도 `Dependency audit` CI가 실패하고 있어서, 두 PR은 그 항목만 빨간 채로 머지됐습니다. 원인은 design-guide 개발 의존성 `ws@8.21.0` 취약점입니다. 2회차도 같은 기준으로 머지할지, 이걸 먼저 고칠지 정해 주실 수 있을까요?
>
> **사용자**: audit 먼저 고치기

## 작업 로그

- 2026-12-11: 루트 `overrides`에 `ws` 패치 하한 추가, bun 1.3.13으로 `bun install`. `bun audit --prod --audit-level=high` 0건. lint·lint:deps·typecheck 통과, 테스트(bff 540 · web 141 · shared 19 pass, 0 fail, 실제 PostgreSQL·Redis), build 통과.
