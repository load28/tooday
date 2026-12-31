# T386 — js-yaml 취약점(GHSA-2xrw-5p2q-h55j)으로 실패하는 Dependency audit 해소

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

`Security / Dependency audit`(`.github/workflows/security.yml`, `bun audit --prod --audit-level=high`)가 코드와 무관하게 실패한다.
main d280252에서도 로컬(bun 1.4.5)에서 같은 결과로 종료 코드 1이다.

```
js-yaml@4.3.2
  workspace:@tooday/design-guide > @tanstack/react-start > @tanstack/start-plugin-core > xmlbuilder2 > js-yaml
  high: js-yaml: Uncontrolled Resource Consumption (>=4.0.0 <4.3.3) - https://github.com/advisories/GHSA-2xrw-5p2q-h55j
```

공지 내용(js-yaml 저장소의 보안 공지 GHSA-2xrw-5p2q-h55j)

- 영향 `>=4.0.0 <4.3.3`과 `>=3.0.0 <3.15.3`, 고친 버전 4.3.3과 3.15.3. CVSS 7.5, 가용성만 영향을 받는다.
- `load`가 매핑의 키로 쓰인 배열을 문자열로 이어 붙일 때 길이를 제한하지 않는다. 같은 별칭을 되풀이한 배열을 키로 쓰면 입력의 제곱으로 메모리와 CPU를 쓴다.

우리에게 닿는 길

- 들어오는 길은 하나다(`bun why js-yaml`): web·design-guide의 `@tanstack/react-start@1.170.0` → `@tanstack/start-plugin-core@1.173.0` →
  `xmlbuilder2@4.0.3` → js-yaml. BFF에는 없다.
- `start-plugin-core`는 Vite 플러그인이라 빌드할 때 쓴다. `xmlbuilder2`를 가져오는 곳은 `build-sitemap.js`뿐이고, `post-build.js`가
  `sitemap.enabled`일 때만 불러온다. 두 앱의 `vite.config.ts`에는 `sitemap` 설정이 없다.
- `xmlbuilder2`가 js-yaml을 부르는 곳은 YAML 문자열을 읽는 `YAMLReader`뿐이고, `build-sitemap.js`는 YAML을 넘기지 않는다.
- 그래서 사용자 입력이 취약한 함수에 닿는 길은 찾지 못했다. 고치는 까닭은 검사가 모든 PR을 막고, 잠긴 버전이 취약 범위에 있기 때문이다.

## 작업 내용

[docs/security/incident-response.md](../security/incident-response.md) 3절의 전이 의존성 절차를 따른다.

- 루트 `package.json`의 `overrides`에서 `js-yaml`을 `^4.3.2`에서 `^4.3.3`(첫 고친 버전)으로 올린다.
- `bun install --lockfile-only`로 `bun.lock`을 맞춘다. 바뀐 줄은 `overrides`의 범위와 js-yaml 항목 둘이다.
- 4.3.3은 2026-12-06에 배포돼 `bunfig.toml`의 `minimumReleaseAge`(3일)를 넘겼다. `--minimum-release-age 0`을 쓰지 않는다.
- `xmlbuilder2`가 선언한 범위 `^4.1.1` 안이다. 배포된 4.3.2와 4.3.3의 `lib`에서 다른 파일은 `loader.js`뿐이고, 키를 문자열로 바꾸는 곳이 바뀐다.

기각한 대안

- `bun audit --ignore`나 검사 기준 낮추기: 취약한 버전이 그대로 남는다.
- js-yaml 5로 올리기: `xmlbuilder2`가 선언한 범위 밖이다.

## 완료 기준

- [x] `bun audit --prod --audit-level=high` 종료 코드 0(bun 1.4.5)
- [x] `bun.lock`에서 js-yaml 말고 다른 패키지의 버전이 그대로
- [x] `--minimum-release-age` 우회와 감사 예외 없음

설치, lint, typecheck, 테스트, 빌드는 PR의 CI로 본다.

## 대화 기록

> **사용자**: 2개 회차 더 진행하자.

## 작업 로그

- 2026-12-31: `overrides`와 `bun.lock`을 올렸다. `bun audit --prod --audit-level=high`가 종료 코드 1에서 0으로 바뀌었다.
- 2026-12-31: npm에 배포된 두 버전을 받아 `load`를 견줬다(Node). 16,017자 입력에서 만들어지는 키의 길이가 4.3.2는 16,003,999자, 4.3.3은 259자다.
