import re,os
C='.dependency-cruiser.cjs';J='scripts/lint-deps.mjs'
TEST="bun run lint:deps && { [ ! -f scripts/lint-deps.test.ts ] || bun test ./scripts/lint-deps.test.ts; }"
s=open(C).read();M=[]
for m in re.finditer(r"    \{\n      name: '([^']+)'.*?\n    \},\n",s,re.S):
    b=m.group(0);n=m.group(1)
    M.append((n+': 규칙을 지움',C,b,''))
    M.append((n+': 경고로 낮춤',C,b,b.replace("severity: 'error'","severity: 'warn'")))
def r(n,o,w): M.append((n,C,o,w))
r('순환: 두 파일만 봄',"to: { circular: true }","to: { circular: true, viaOnly: { path: 'a\\\\.ts$' } }")
r('app: shared를 허용',"pathNot: ['^apps/web/src/(app|routes)/']","pathNot: ['^apps/web/src/(app|routes|shared)/']")
r('app: 새 폴더를 허용(이름으로 막기)',"from: { path: '^apps/web/src/[^/]+/', pathNot: ['^apps/web/src/(app|routes)/'] }","from: { path: '^apps/web/src/(features|entities|shared|styles)/' }")
r('app: src 바로 아래도 막음',"from: { path: '^apps/web/src/[^/]+/', pathNot","from: { path: '^apps/web/src/', pathNot")
r('app: 통신만 막음',"to: { path: '^apps/web/src/app/' }","to: { path: '^apps/web/src/app/(trpc|bff-fetch)' }")
r('서버 캐시: 이름 하나 빠짐',"|cache-session|","|")
r('Query: 이름 하나 빠짐',"|query-db-collection|","|")
r('Query: tRPC 빠짐',"|@trpc/)","|@trpcx/)")
r('Query: 라우터까지 막음',"react-router-ssr-query)","react-router)")
r('bff 진입점: 아무 파일이나',"pathNot: ['^apps/bff/src/contract\\\\.ts$']","pathNot: ['^apps/bff/src/']")
r('bff 모듈: 자기 모듈도 막음',"to: { path: '^apps/bff/src/modules/([^/]+)/', pathNot: ['^apps/bff/src/modules/$1/'] }","to: { path: '^apps/bff/src/modules/([^/]+)/adapters', pathNot: [] }")
r('platform: 바로 아래만',"from: { path: '^apps/bff/src/platform/' }","from: { path: '^apps/bff/src/platform/[^/]+$' }")
r('층: app을 뺌',"from: { path: '^apps/web/src/(shared|app)/' }","from: { path: '^apps/web/src/(shared)/' }")
r('층: entities를 뺌',"to: { path: '^apps/web/src/(features|routes|entities)/' }","to: { path: '^apps/web/src/(features|routes)/' }")
r('entities: routes를 뺌',"to: { path: '^apps/web/src/(features|routes)/' },\n    },\n    {\n      name: 'web-no-cross-entity'","to: { path: '^apps/web/src/(features)/' },\n    },\n    {\n      name: 'web-no-cross-entity'")
r('타입 import를 안 봄',"tsPreCompilationDeps: true","tsPreCompilationDeps: false")
r('제외: features를 통째로',"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '/features/',")
r('제외: 테스트를 봄',"        '\\\\.(test|spec)\\\\.(ts|tsx)$',\n","")
def j(n,o,w): M.append((n,J,o,w))
j('packages를 안 봄',"['apps', 'packages']","['apps']")
j('검증 안 함',"validate: true","validate: false")
j('별칭을 안 읽음',"{ ...rules.options.enhancedResolveOptions, alias }","rules.options.enhancedResolveOptions")
if 'process.exitCode = 1' in open(J).read():
    j('위반 수를 종료 코드로',"process.exitCode = 1","process.exitCode = result.exitCode")
    j('첫 실패에서 멈춤',"if (result.exitCode !== 0) process.exitCode = 1;","if (result.exitCode !== 0) { process.exitCode = 1; break; }")
    j('늘 성공',"process.exitCode = 1","process.exitCode = 0")
    j('마지막 폴더의 결과만',"if (result.exitCode !== 0) process.exitCode = 1;","process.exitCode = result.exitCode === 0 ? 0 : 1;")
MUTANTS=M
