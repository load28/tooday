# T345 — `app/`은 앱을 조립하는 곳만 가져온다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-25
- 완료: 2026-12-25

## 배경

웹의 의존 규칙 `web-ui-no-query-or-transport`는 화면(`features`)이 BFF 통신을 직접 부르지 못하게 하면서, 막을 `app/`의 파일을 **이름으로** 적었다(`trpc|bff-fetch|refresh-session|ssr-headers`). 새 파일은 이름을 더해야만 막힌다. T344에서 파일을 나눌 때 실제로 이름 셋을 더해야 했다.

main 60b6751에서 `app/`의 파일 19개(테스트 제외)를 하나씩 가져와 쟀다.

| 가져오는 곳 | main이 막는 수 |
| --- | --- |
| `features` | 4 (SSE, 세션 쿠키, 갱신 키, 실행 설정 등 15개가 통과) |
| `entities` | 19 |
| `shared`, `shared/ui`, `styles`, `src` 아래에 새로 만든 폴더 | 0 |

README는 의존 방향을 `entities → app/shared`로 적어 entities가 `app`을 가져와도 되는 것처럼 읽힌다. 규칙은 이미 막고 있으므로 문서가 틀렸다.

## 작업 내용

목적 하나: 막을 파일을 적는 대신 **가져와도 되는 곳**을 적는다. 제품 코드는 바꾸지 않는다.

- 새 규칙 `web-app-only-from-assembly`: `src` 아래 폴더 가운데 `app`과 `routes`가 아닌 곳은 `app/`을 가져올 수 없다. `src` 바로 아래의 파일(`router.tsx`, `start.ts`, `server.ts`)은 폴더 안에 있지 않아 걸리지 않는다.
- 같은 사실을 두 번 적지 않게 `web-ui-no-query-or-transport`와 `web-entities-direction`에서 `app`을 뺀다. 앞의 것은 Query와 tRPC 라이브러리만 막는다.
- `web-ui-no-query-or-transport`, `web-layer-direction`, `web-entities-direction`의 설명을 규칙이 실제로 막는 것에 맞춘다. 첫째와 셋째는 `app`을 새 규칙에 넘긴 것 말고는 막는 범위가 그대로고, 둘째는 모두 그대로다.
- README의 폴더 설명과 의존 방향, `docs/conventions/web-entities.md`의 의존 방향과 Query를 쓰는 자리의 설명을 규칙과 맞춘다. 뒤의 문서는 Query를 "DB 컬렉션 내부에 한정한다"고 적었지만, 규칙이 막는 곳은 `features`뿐이고 `shared/command-mutation.ts`도 쓴다.

문서에 "`src` 안에서는"이라고 적은 까닭: `src` 밖의 `apps/web/vite.config.ts`와 `scripts/`의 검사도 `app/`의 파일을 가져온다. 앞의 것은 규칙의 `from`에 들지 않고, 뒤의 것은 `lint:deps`가 보는 폴더(`apps`, `packages`)가 아니다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| `features`의 규칙에서 이름 대신 `app/` 폴더를 막기 | `shared`, `styles`, 새 폴더는 여전히 통과한다. 지금 이 셋에서 가져오는 곳이 없어 함께 막아도 고칠 코드가 없다 |
| `app/`을 통신과 문서로 나눠 통신만 막기 | 파일을 어느 쪽에 둘지 또 정해야 하고, 문서 쪽 파일(nonce, 보안 헤더)도 화면이 쓸 까닭이 없다 |

## 완료 기준

- [x] 지금 코드가 고친 곳 없이 새 규칙을 통과한다
- [x] 허용한 곳이 아닌 폴더에서 `app/`의 파일을 가져오면 `bun run lint:deps`가 실패한다
- [x] 전에 막던 다른 방향을 그대로 막는다

## 확인한 것

작업 환경에 의존성이 없어 CI 임시 커밋으로 `scripts/lint-deps.mjs`를 그대로 돌려 재고 되돌렸다([실행](https://github.com/load28/tooday/actions/runs/51622034696)). 그 뒤 규칙이 막는 범위는 바뀌지 않았다.

**자리마다 `app/`의 파일 19개를 하나씩 가져온다.**

| 가져오는 곳 | main | 고친 뒤 |
| --- | --- | --- |
| `features` | 4 | 19 |
| `entities` | 19 | 19 |
| `shared`, `shared/ui`, `styles` | 0 | 19 |
| 새 폴더, 그 안의 깊은 폴더, 이름이 비슷한 폴더(`app-tools`, `routes2`) | 0 | 19 |
| `routes`, `routes/_app`, `src` 바로 아래, `app` | 0 (맞음) | 0 (맞음) |

**가져오는 모양 열둘**도 막는 자리 아홉에서 모두 막는다: `import type`, `import { type … }`, `import('…').T`, `typeof import('…')`, 다시 내보내기 셋(이름, `*`, 타입), 동적 `import()` 둘, 확장자를 붙인 것, `?url`을 붙인 CSS, 상대 경로. 타입만 가져오는 것을 막는 것은 `tsPreCompilationDeps: true`다. 끄면 열둘 가운데 타입만 쓰는 넷이 통과한다.

**파일의 종류:** `.tsx`, `.fixture.ts`, `.stylex.ts`는 막고, 테스트(`.test.ts`)와 생성 파일(`.gen.ts`)은 전처럼 검사하지 않는다(`options.exclude`).

**전에 막던 것:** entities → features·routes·다른 entity, app·shared → entities·features·routes, features → routes·다른 feature·서버 캐시 내부·`@trpc/`·`@tanstack/react-query`·`@tanstack/query-db-collection` 열다섯을 앞뒤 모두 같은 규칙이 막는다.

**규칙을 한 군데씩 잘못 고친 것 열다섯**

- 지금 코드만으로 `lint:deps`가 실패하는 것은 셋이다: `routes`를 허용하지 않음, `app` 안을 허용하지 않음, `src` 바로 아래까지 막음.
- 나머지 열둘은 지금 코드에 위반이 없어 `lint:deps`가 통과하고, 위 확인용 파일을 넣어야 결과가 달라진다: 막는 곳을 `features`만 또는 `features`와 `entities`만으로 좁힘, 한 단계 폴더만 봄, 막을 파일을 다시 이름으로 적음, `.ts`만 막음, 경로 끝의 `/`를 뺌(가져오는 쪽, 가져올 쪽), `warn`으로 낮춤, 새 규칙을 지움, `@trpc/`를 뺌, entities의 규칙에서 `routes`를 뺌, `tsPreCompilationDeps`를 끔.

## 대가와 한계

- 위의 열둘처럼 규칙을 느슨하게 고치거나 지워도 CI가 알려 주지 않는다. 이 저장소의 다른 의존 규칙도 그렇다.
- `src` 바로 아래에 새로 만든 파일은 `app/`을 가져올 수 있다. 조립하는 자리로 정했기 때문이다.
- 규칙은 바로 가져오는 것만 본다. `src` 바로 아래의 파일이 `app/`의 것을 다시 내보내면 다른 폴더가 그 파일을 거쳐 쓸 수 있다. `styles`와 새 폴더는 `routes`를 가져오는 것도 막히지 않아 `routes`의 파일을 거쳐도 그렇다. main도 같고, 지금 그런 코드는 없다.
- 앞선 태스크 문서가 적은 옛 의존 방향과 규칙은 그때의 기록이라 고치지 않았다.
- 사용자에게 보이는 변화는 없다.

## 대화 기록

> **사용자**(2026-12-12): 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**(2026-12-23): 회차에 4개를 수향하도록하고 3,4번같은 내용도 골고르 포함시키도록하자 지금은 너무 편향됨
>
> **사용자**(2026-12-24): 주간 한도기 다찰때까지 회차진행해
>
> **사용자**(2026-12-25): 계속 진행해

## 작업 로그

- 2026-12-25: 규칙을 더하고 문서를 맞췄다. CI 임시 커밋으로 main의 규칙, 고친 규칙, 잘못 고친 열다섯을 견주고 되돌렸다.
- 2026-12-25: [리뷰](https://github.com/load28/tooday/pull/361#issuecomment-8039338351)를 받아 `web-ui-no-query-or-transport`의 설명을 `features`로 좁히고, 거쳐 가져오는 한계에 `routes`를 더했다.
