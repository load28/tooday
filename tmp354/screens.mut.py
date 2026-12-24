W='apps/web/src/'
R,A,P,I=W+'router.tsx',W+'routes/_app/route.tsx',W+'routes/_public/route.tsx',W+'routes/index.tsx'
TEST='NO_COLOR=1 bun test ./scripts/signed-in-screens.test.ts 2>&1'
D="import { createSessionView, createTaskServerCache } from '@/routes/_app/-signed-in';\n"
MUTANTS=[
('라우터가 정적으로 가져옴',R,"import { routeTree }","import { createTaskServerCache as keep } from '@/entities/task/server-cache';\n(globalThis as { keep?: unknown }).keep = keep;\nimport { routeTree }"),
('로그인 화면이 DB를 가져옴',W+'features/auth/login-screen.tsx',"import * as v from 'valibot';","import { DbClient } from '@tanstack/react-db';\nimport * as v from 'valibot';\n(globalThis as { keep?: unknown }).keep = DbClient;"),
('화면 모듈을 거치지 않고 받음',R,"await import('@/routes/_app/-signed-in');\n","{ ...(await import('@/entities/auth/session-view')), ...(await import('@/entities/task/server-cache')) };\n"),
('실패해도 새로 안 엶',R,"importOrReload(importSignedInCode, signal)","importSignedInCode()"),
('미리 받다 실패해도 새로 엶',R,"void importSignedInCode().catch(() => {})","void loadSignedInCode().catch(() => {})"),
('미리 받지 않음(로그인)',P,"  useEffect(prefetchSignedInCode, [prefetchSignedInCode]);\n",""),
('미리 받지 않음(첫 주소)',I,"    context.prefetchSignedInCode();\n",""),
('hydrate가 코드를 안 받음',R,"      await loadSignedInCode();\n",""),
]
