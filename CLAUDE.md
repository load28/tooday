# CLAUDE.md

이 파일은 인덱스만 둔다. 실제 내용은 각 문서를 읽는다.

## 프로젝트 이해

- [README.md](README.md) — 아키텍처, 디렉토리 전략(도메인 수직 슬라이스 + 헥사고날
  라이트, 의존 방향), 스택, 스크립트. 작업 전 반드시 읽는다.
- [docs/authentication-architecture.md](docs/authentication-architecture.md) — 인증 구조.
- [docs/task-sharing-architecture.md](docs/task-sharing-architecture.md) — 태스크 공유 설계 제안
  (미구현). 지금 동기화 원리(스냅샷+seq+tombstone+커서)를 재사용해 채팅 공유·변경 반영을 얹는 방법.
- [docs/native-app-architecture.md](docs/native-app-architecture.md) — 네이티브 앱(Swift·Kotlin WebView) 설계 제안
  (미구현). 앱이 로그인해 WebView에 웹 세션을 만들어 주고, 탭바·브리지·수명·딥링크를 맡는다.
- [docs/native-bridge-design.md](docs/native-bridge-design.md) — 앱과 WebView 연동의 상세 설계 제안(미구현).
  프로토콜, 이벤트, 데이터의 주인, 인증, 네이티브 기능 호출.

## 회차 작업 (Claude Code)

- [docs/claude-code-workflow.md](docs/claude-code-workflow.md) — `/round`로 도는 개선 회차의 원칙과 흐름. 메인 세션이
  설계·구현하고 `.claude/agents/reviewer.md`가 PR마다 관점별(설계·구조, 정확성·테스트, 보안, 문서·운영)로 리뷰·머지한다.

## 태스크 관리 (docs/tasks/)

**모든 작업은 태스크 문서로 시작한다.** 새 지시를 받으면 코드를 만지기 전에
[docs/tasks/index.md](docs/tasks/index.md)의 규칙대로
[\_template.md](docs/tasks/_template.md)를 복사해 태스크 파일부터 만든다 —
하나의 태스크 = 하나의 파일, 해당 대화를 원문으로 기록, 완료 시 상태·완료일을
기입하고 인덱스 표를 갱신한다.

## 보안

- 부작용(쓰기·삭제·외부 호출 등 상태 변경)은 tRPC mutation으로만 둔다. query(GET)는 CSRF 검사 대상이 아니므로 부작용을 넣지 않는다.
  예외는 `GET /auth/web-session` 하나다(T430). 앱의 WebView가 표를 `X-Web-Ticket` 헤더로 싣고 열어 웹 세션을 만든다. 이 헤더를 CORS `allowHeaders`에 넣지 않아 남의 사이트는 보낼 수 없다.
- 웹과 BFF는 같은 origin으로 배포하지 않는다. `X-Client: native` 본문 토큰 차단은 CORS preflight에 기대므로, 같은 origin이면 XSS 스크립트가 이 헤더로 토큰을 꺼낼 수 있다.
- 웹이 던지는 오류에는 BFF 응답(헤더·URL·본문)과 검증한 값을 싣지 않는다. 남기는 것은 HTTP 상태, 형식을 확인한 요청 id, 원인의 이름과 코드이고 `meta`에만 둔다. `message`는 화면과 HTML로 나간다(T240).

## 컨벤션 (docs/conventions/)

- [ui-styling.md](docs/conventions/ui-styling.md) — shared/ui가 관리하는 속성은
  `sx`로 덮지 않고 variant prop으로 지정한다. StyleX 병합 규칙(레이어가 아니라
  `stylex.props()` 인자 순서), 자손 스타일 변수, 토큰 파일 규칙도 여기.
- [ui-composition.md](docs/conventions/ui-composition.md) — 새 인터랙티브 컴포넌트는
  Ark 프리미티브(상태·a11y) + 베이스 버튼 `BaseButton`(asChild) + 베이스 뒤에 병합하는
  고유 스타일로 조립한다.
- [type-safety.md](docs/conventions/type-safety.md) — 계약을 한 곳에 선언하고 타입이
  정확히 추론되게 설계해 어긋남을 컴파일 타임에 잡는다 (예: i18n 스키마, satisfies 라우트 경로).
- [web-entities.md](docs/conventions/web-entities.md) — FSD는 전면 도입이 아니라 단위별
  점진 채택. 현재는 entities만 — 도메인 지식 + 여러 feature 공용 코드의 자리.
- [web-cache-policy.md](docs/conventions/web-cache-policy.md) — 뮤테이션 후 캐시 갱신
  DB 액션·페이지 Store·서버 집계 Query의 역할, 범위별 캐시와 SSR·세션 정리, 에러 표면화,
  queryKey 파생(`trpc.x.queryKey(input)`) 통일.
- [git-commits.md](docs/conventions/git-commits.md) — **절대 규칙.** 커밋은 태스크 단위로
  하고 제목 끝에 `(T0XX)`로 태스크 번호를 명시한다. 영어 conventional 제목 + 한국어
  "한다"체 본문, AI attribution 금지.
- [db-migrations.md](docs/conventions/db-migrations.md) — 롤링 배포 호환 마이그레이션. 프로덕션은 배포 전 Job이
  적용하고, 호환되지 않는 변경은 확장 → 배포 → 축소 두 번으로 나눈다.
- [test-time.md](docs/conventions/test-time.md) — vitest 가짜 타이머 테스트는 `vi.waitFor` 대신 시간을
  직접 움직이고(`vi.waitFor`는 타이머를 앞당긴다), 웹 테스트의 `Math.random`은 0.5로 고정돼 있다.
- [ci-steps.md](docs/conventions/ci-steps.md) — 검증 워크플로(PR이나 main의 모든 커밋에 도는 것)의 단계가 빠지거나 바뀌면 CI가 실패한다. scripts의 검사는
  한 줄 단계로 두고, 도구를 직접 부르는 단계를 더하거나 바꾸면 `.github/pr-tool-steps.yml`에도 적는다.

새 컨벤션이 생기면 docs/conventions/에 문서를 추가하고 여기 인덱스에 한 줄로 등록한다.
