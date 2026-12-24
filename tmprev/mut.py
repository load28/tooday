import sys,subprocess,re,time
i,n=map(int,sys.argv[1].split('/'))
C='.dependency-cruiser.cjs';J='scripts/lint-deps.mjs';T='scripts/lint-deps.test.ts'
M=[]
def r(name,o,w,f=C): M.append((name,[(f,o,w)]))
def rule(name,rn,o,w):
    s=open(C).read(); b=re.search(r"    \{\n      name: '"+re.escape(rn)+r"'.*?\n    \},\n",s,re.S).group(0)
    assert o in b,(name,o); M.append((name,[(C,b,b.replace(o,w,1))]))
TS="to: { "
F="web-features-no-server-cache-internals"
rule('서버캐시 from .ts만',F,"features/'","features/.*\\\\.ts$'")
rule('서버캐시 to .ts만',F,")\\\\.'",")\\\\.ts$'")
rule('서버캐시 to 앞만 맞춤(점 없음, 넓힘)',F,")\\\\.'",")'")
rule('서버캐시 entities/task만',F,"entities/[^/]+/","entities/task/")
rule('서버캐시 타입은 허용',F,TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('쿼리 타입은 허용','web-ui-no-query-or-transport',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('쿼리 from tsx 제외','web-ui-no-query-or-transport',"features/' }","features/', pathNot: ['\\\\.tsx$'] }")
rule('app 타입은 허용','web-app-only-from-assembly',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('app 동적은 허용','web-app-only-from-assembly',TS,TS+"dynamic: false, ")
rule('app from tsx 제외','web-app-only-from-assembly',"(app|routes)/']","(app|routes)/', '\\\\.tsx$']")
rule('app: src 두 단계부터만','web-app-only-from-assembly',"src/[^/]+/'","src/[^/]+/[^/]+/'")
rule('app: csp-nonce 허용','web-app-only-from-assembly',"src/app/' }","src/app/', pathNot: ['csp-nonce'] }")
rule('순환: 타입은 허용','no-circular',"circular: true","circular: true, viaOnly: { dependencyTypesNot: ['type-only'] }")
rule('순환: 동적은 허용','no-circular',"circular: true","circular: true, viaOnly: { dependencyTypesNot: ['dynamic-import'] }")
rule('순환: bff 빠짐','no-circular',"from: {}","from: { pathNot: '^apps/bff/' }")
rule('순환: packages 빠짐','no-circular',"from: {}","from: { pathNot: '^packages/' }")
rule('순환: routes 빠짐','no-circular',"from: {}","from: { pathNot: '/routes/' }")
rule('shared: 웹만 막음','shared-cannot-import-apps',"'^apps/'","'^apps/web/'")
rule('shared: 새 앱 허용','shared-cannot-import-apps',"'^apps/'","'^apps/(web|bff)/'")
rule('shared: 타입은 허용','shared-cannot-import-apps',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('bff→web 타입은 허용','bff-cannot-import-web',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('bff→web from src/modules만','bff-cannot-import-web',"'^apps/bff'","'^apps/bff/src/modules'")
rule('진입점: 타입은 허용','web-only-bff-entry',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('진입점: from app·routes만','web-only-bff-entry',"'^apps/web/'","'^apps/web/src/(app|routes)/'")
rule('진입점: contract 이름이면 어디든','web-only-bff-entry',"'^apps/bff/src/contract","'contract")
rule('모듈: 포트만 막음','bff-no-cross-module',"modules/([^/]+)/', pathNot","modules/([^/]+)/ports', pathNot")
rule('모듈: 타입은 허용','bff-no-cross-module',"pathNot: ['^apps/bff/src/modules/$1/']","dependencyTypesNot: ['type-only'], pathNot: ['^apps/bff/src/modules/$1/']")
rule('platform: auth만','bff-platform-no-modules',"modules/'","modules/auth/'")
rule('platform: 타입은 허용','bff-platform-no-modules',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('feature끼리: auth는 허용','web-no-cross-feature',"features/$1/'","features/($1|auth)/'")
rule('feature끼리: $1 접두(tasks2 허용)','web-no-cross-feature',"features/$1/'","features/$1'")
rule('feature끼리: from tsx 제외','web-no-cross-feature',"([^/]+)/' },\n      to","([^/]+)/', pathNot: ['\\\\.tsx$'] },\n      to")
rule('층: 타입은 허용','web-layer-direction',TS,TS+"dependencyTypesNot: ['type-only'], ")
rule('entities: tsx 제외','web-entities-direction',"entities/' }","entities/', pathNot: ['\\\\.tsx$'] }")
rule('entity끼리: 타입은 허용','web-no-cross-entity',"pathNot: ['^apps/web/src/entities/$1/']","dependencyTypesNot: ['type-only'], pathNot: ['^apps/web/src/entities/$1/']")
rule('넓힘: features→entities 전부',F,"/(server-cache|task-sync|source-rows|cache-session|commands|ports|scope|queries|summaries)\\\\.'","/'")
rule('넓힘: bff-no-cross-module platform까지','bff-no-cross-module',"to: { path: '^apps/bff/src/modules/([^/]+)/'","to: { path: '^apps/bff/src/(modules/([^/]+)|platform)/'")
rule('넓힘: entities→shared','web-entities-direction',"(features|routes)/' }","(features|routes|shared)/' }")
r('제외: tsx 모두',"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '\\\\.tsx$',")
r('제외: routes',"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '/routes/',")
r('제외: shared/ui',"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '/shared/ui/',")
r('제외: packages',"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '^packages/',")
r('제외: node_modules',"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', 'node_modules',")
r('exports를 안 봄',"exportsFields: ['exports'],","")
r('조건 이름 비움',"conditionNames: ['import', 'require', 'node', 'default', 'types'],","conditionNames: [],")
r('doNotFollow 뺌',"    doNotFollow: { path: 'node_modules' },\n","")
r('doNotFollow: web',"doNotFollow: { path: 'node_modules' }","doNotFollow: { path: '(node_modules|apps/bff)' }")
r('extractorOptions: es만',"    progress: {","    moduleSystems: ['es6'],\n    progress: {")
r('includeOnly src/features',"    progress: {","    includeOnly: '^(apps/web|node_modules)',\n    progress: {")
r('tsConfig 안 넘김',"{ tsConfig },","{},",J)
r('숨은 폴더: 이름순 첫 폴더만',".sort(),",".sort().slice(0, 2),",J)
r('캐시 폴더를 함께 씀',"dependency-cruiser/${target}`","dependency-cruiser`",J)
r('캐시 끔',"strategy: 'metadata'","strategy: 'content'",J)
r('출력 안 함',"console.log(`${target}\\n${result.output}`);","",J)
row="""  {
    rule: 'web-framer-motion-only-in-press-button',
    forbidden: everyPair([`${WEB}/shared/ui`, `${WEB}/features/today`, `${WEB}/routes/_app`], ['framer-motion']),
    allowed: [[`${WEB}/shared/ui`, '@tanstack/react-store']],
  },
"""
new="""  forbidden: [
    {
      name: 'web-framer-motion-only-in-press-button',
      severity: 'error',
      from: { path: '^apps/web/src/', pathNot: ['^apps/web/src/shared/ui/press-button\\\\.tsx$'] },
      to: { path: '(^|/)framer-motion(/|$)' },
    },
"""
add=[(C,"  forbidden: [\n",new)]
withrow=add+[(T,"const ruleCases: readonly RuleCase[] = [\n","const ruleCases: readonly RuleCase[] = [\n"+row)]
M.append(('T352 규칙만 (실패해야 함)',add))
M.append(('T352 규칙+표 (테스트 통과해야 함)',withrow))
M.append(('T352 규칙+표, shared/ui 모두 허용',withrow+[(C,"press-button\\\\.tsx$'","'")]))
def sh(c):
    p=subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace');return p.returncode,p.stdout+p.stderr
bad=[m[0] for m in M for (f,o,w) in m[1] if o not in open(f).read() and len(m[1])==1]
assert not bad,bad
for k,(name,edits) in enumerate(M):
    if k%n!=i: continue
    saved={f:open(f).read() for f in (C,J,T)}
    for f,o,w in edits:
        s=open(f).read(); assert o in s,(name,o); open(f,'w').write(s.replace(o,w,1))
    t0=time.time(); l,lo=sh('bun run lint:deps'); t,to=sh('bun test ./scripts/lint-deps.test.ts')
    fails=re.findall(r'^\(fail\) (.*?)(?: \[.*)?$',to,re.M)
    print(f"## {'caught' if t else 'MISSED'} | {name} | lint {l} test {t} fails {len(fails)} {time.time()-t0:.0f}s | {'; '.join(fails[:2])[:220]}",flush=True)
    if l and 'error' not in lo or (l and not t): print(lo[-500:])
    for f,s in saved.items(): open(f,'w').write(s)
print(sh('git status --short')[1])
