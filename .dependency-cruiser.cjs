/**
 * 모든 앱과 패키지의 공용 의존성 규칙.
 * `bun run lint:deps`가 scripts/lint-deps.mjs를 실행한다.
 * 실행 스크립트가 각 tsconfig의 별칭을 읽고 대상별 캐시를 분리한다.
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: 'web-features-no-server-cache-internals',
      severity: 'error',
      comment: '화면과 클라이언트 Store는 context의 조회·명령만 사용한다. 서버 캐시 생성과 수명 관리는 조립 계층에 한정한다.',
      from: { path: '^apps/web/src/features/' },
      to: { path: '^apps/web/src/entities/[^/]+/(server-cache|task-sync|source-rows|cache-session|commands|ports|scope|queries|summaries|session-query|session-view|hydration)\\.' },
    },
    {
      name: 'web-ui-no-query-or-transport',
      severity: 'error',
      comment: 'features는 DB·Store·업무 액션으로 접근한다. Query와 tRPC 라이브러리를 직접 import 할 수 없다.',
      from: { path: '^apps/web/src/features/' },
      to: { path: '(@tanstack/(react-query|query-core|query-db-collection|react-router-ssr-query)|@trpc/)' },
    },
    {
      name: 'web-app-only-from-assembly',
      severity: 'error',
      comment:
        'web app(통신·문서 헤더 같은 앱 인프라)은 앱을 조립하는 routes와 src 바로 아래의 파일만 import 할 수 있습니다 — 다른 폴더는 필요한 통신을 포트로 받습니다 (docs/conventions/web-entities.md).',
      from: { path: '^apps/web/src/[^/]+/', pathNot: ['^apps/web/src/(app|routes)/'] },
      to: { path: '^apps/web/src/app/' },
    },
    {
      name: 'web-framer-motion-only-in-press-button',
      severity: 'error',
      comment:
        'framer-motion은 shared/ui/press-button.tsx만 import 할 수 있습니다 — 첫 묶음에는 누름 효과에 쓰는 기능만 싣습니다 (docs/conventions/ui-composition.md).',
      from: { path: '^apps/web/src/', pathNot: ['^apps/web/src/shared/ui/press-button\\.tsx$'] },
      to: { path: '(^|/)framer-motion/dist/(es/)?dom\\.' },
    },
    {
      name: 'web-ark-field-only-in-shared-ui',
      severity: 'error',
      comment:
        'Ark의 Field는 shared/ui/field.tsx와 input.tsx만 import 할 수 있습니다 — 입력 칸은 Input·TextField·PasswordInput으로 만들어 비밀번호 칸에 상한을 걸 길을 남기지 않습니다. @ark-ui/react 전체 묶음도 Field를 내보내므로 함께 막습니다 (docs/conventions/ui-composition.md).',
      from: { path: '^apps/web/src/', pathNot: ['^apps/web/src/shared/ui/(field|input)\\.tsx$'] },
      to: { path: '(^|/)@ark-ui/react/dist/(index|components/field/index)\\.' },
    },
    {
      name: 'web-framer-motion-only-dom-entry',
      severity: 'error',
      comment:
        'framer-motion에서는 framer-motion/dom만 import 할 수 있습니다 — motion.*와 m.*는 단추마다 이벤트를 듣고, motion.*는 끌기 코드까지 싣습니다 (docs/conventions/ui-composition.md).',
      from: { path: '^apps/web/src/' },
      to: { path: '(^|/)framer-motion(/|$)', pathNot: ['(^|/)framer-motion/dist/(es/)?dom\\.'] },
    },
    {
      name: 'no-circular',
      severity: 'error',
      comment: '순환 의존성을 금지합니다.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'shared-cannot-import-apps',
      severity: 'error',
      comment: 'packages/shared는 apps/*를 import 할 수 없습니다 (단방향 의존성).',
      from: { path: '^packages/shared' },
      to: { path: '^apps/' },
    },
    {
      name: 'bff-cannot-import-web',
      severity: 'error',
      comment: 'apps/bff는 apps/web을 import 할 수 없습니다 (단방향 의존성).',
      from: { path: '^apps/bff' },
      to: { path: '^apps/web' },
    },
    {
      name: 'web-only-bff-entry',
      severity: 'error',
      comment: 'apps/web은 apps/bff 내부 모듈을 import 할 수 없습니다 — 계약은 packages/shared와 @tooday/bff 진입점(AppRouter 타입)으로만 받습니다.',
      from: { path: '^apps/web/' },
      to: { path: '^apps/bff/', pathNot: ['^apps/bff/src/contract\\.ts$'] },
    },
    {
      name: 'bff-no-cross-module',
      severity: 'error',
      comment: 'bff 도메인 모듈끼리 직접 import 금지 — 조립은 trpc/router.ts와 app 부트스트랩에서만.',
      from: { path: '^apps/bff/src/modules/([^/]+)/' },
      to: { path: '^apps/bff/src/modules/([^/]+)/', pathNot: ['^apps/bff/src/modules/$1/'] },
    },
    {
      name: 'bff-platform-no-modules',
      severity: 'error',
      comment: 'bff platform(인프라·횡단 관심사)은 도메인 모듈을 알 수 없습니다.',
      from: { path: '^apps/bff/src/platform/' },
      to: { path: '^apps/bff/src/modules/' },
    },
    {
      name: 'web-no-cross-feature',
      severity: 'error',
      comment:
        'web feature 슬라이스끼리 직접 import 금지 — 도메인 공용은 entities/, 도메인 무관은 shared/로 승격하고, 조립은 routes(배선 층)에서만.',
      from: { path: '^apps/web/src/features/([^/]+)/' },
      to: { path: '^apps/web/src/features/([^/]+)/', pathNot: ['^apps/web/src/features/$1/'] },
    },
    {
      name: 'web-layer-direction',
      severity: 'error',
      comment:
        'web 레이어는 routes → features → entities → shared 단방향 — shared와 app은 위의 세 레이어를 import 할 수 없습니다.',
      from: { path: '^apps/web/src/(shared|app)/' },
      to: { path: '^apps/web/src/(features|routes|entities)/' },
    },
    {
      name: 'web-entities-direction',
      severity: 'error',
      comment: 'web entities(모델·컬렉션·액션)는 상위 레이어인 features와 routes를 import 할 수 없습니다 — FSD 부분 채택 (docs/conventions/web-entities.md).',
      from: { path: '^apps/web/src/entities/' },
      to: { path: '^apps/web/src/(features|routes)/' },
    },
    {
      name: 'web-no-cross-entity',
      severity: 'error',
      comment: 'web entities 슬라이스끼리 직접 import 금지 — 슬라이스는 서로 독립이다.',
      from: { path: '^apps/web/src/entities/([^/]+)/' },
      to: { path: '^apps/web/src/entities/([^/]+)/', pathNot: ['^apps/web/src/entities/$1/'] },
    },
    {
      name: 'web-features-no-routes',
      severity: 'error',
      comment: 'web features는 routes(라우팅 배선)를 import 할 수 없습니다.',
      from: { path: '^apps/web/src/features/' },
      to: { path: '^apps/web/src/routes/' },
    },
  ],
  options: {
    // import type도 아키텍처 경계 위반이므로 컴파일 전 의존성 기준으로 검사한다
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    doNotFollow: { path: 'node_modules' },
    exclude: {
      path: [
        '\\.gen\\.ts$',
        '\\.css\\.ts$',
        '\\.(test|spec)\\.(ts|tsx)$',
        '^(apps|packages)/[^/]+/dist/',
        '(^|/)styled-system/',
        '(^|/)\\.output/',
        '(^|/)\\.turbo/',
        '(^|/)\\.tanstack/',
      ],
    },
    progress: { type: 'none' },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
