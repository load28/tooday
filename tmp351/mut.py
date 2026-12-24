import sys,subprocess,re,os,time
mode,part=sys.argv[1],sys.argv[2]
i,n=map(int,part.split('/'))
C='.dependency-cruiser.cjs';J='scripts/lint-deps.mjs';T='scripts/lint-deps.test.ts'
ns={};exec(open('tmp351/base.py').read(),ns)
design=ns['MUTANTS']
own=[]
def m(name,f,o,w): own.append((name,f,o,w))
m('규칙 추가, 표에 없음',C,"  forbidden: [\n","  forbidden: [\n    { name: 'new-rule', severity: 'error', from: { path: '^apps/web/src/zzz/' }, to: { path: '^apps/bff/' } },\n")
m('이름 없는 규칙 추가',C,"  forbidden: [\n","  forbidden: [\n    { severity: 'error', from: { path: '^apps/web/src/zzz/' }, to: { path: '^apps/bff/' } },\n")
m('표에 이름만, 막을 예 없음',T,"    forbidden: [[`${WEB}/features/today`, `${WEB}/routes/_app/route`]],","    forbidden: [],")
m('넓힘: features 규칙이 shared까지',C,"to: { path: '^apps/web/src/routes/' }","to: { path: '^apps/web/src/(routes|shared)/' }")
m('겹침: features→routes를 둘이 막음',C,"to: { path: '^apps/web/src/([^/]+)/' }" if False else "from: { path: '^apps/web/src/(shared|app)/' }","from: { path: '^apps/web/src/(shared|app|features)/' }")
m('느슨: app-tools 허용',C,"pathNot: ['^apps/web/src/(app|routes)/']","pathNot: ['^apps/web/src/(app|routes)']")
m('느슨: query-core 빠짐',C,"|query-core|","|")
m('느슨: ssr-query 빠짐',C,"|react-router-ssr-query)",")")
m('느슨: trpc client만',C,"|@trpc/)","|@trpc/client)")
m('좁힘: feature 바로 아래만',C,"from: { path: '^apps/web/src/features/([^/]+)/' }","from: { path: '^apps/web/src/features/([^/]+)/[^/]+$' }")
m('좁힘: entity 바로 아래만',C,"from: { path: '^apps/web/src/entities/([^/]+)/' }","from: { path: '^apps/web/src/entities/([^/]+)/[^/]+$' }")
m('좁힘: shared/ui만',C,"from: { path: '^apps/web/src/(shared|app)/' }","from: { path: '^apps/web/src/(shared/ui|app)/' }")
m('좁힘: 모듈 어댑터만',C,"from: { path: '^apps/bff/src/modules/([^/]+)/' }","from: { path: '^apps/bff/src/modules/([^/]+)/adapters/' }")
m('넓힘: bff가 shared도 못 씀',C,"to: { path: '^apps/web' }","to: { path: '^(apps/web|packages)' }")
m('info로 낮춤',C,"name: 'web-no-cross-feature',\n      severity: 'error'","name: 'web-no-cross-feature',\n      severity: 'info'")
m('순환: warn',C,"name: 'no-circular',\n      severity: 'error'","name: 'no-circular',\n      severity: 'ignore'")
m('순환: 웹만',C,"      from: {},","      from: { path: '^apps/web/' },")
m('제외: 모든 파일',C,"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '^apps/', '^packages/',")
m('제외: .ts 모두',C,"'\\\\.gen\\\\.ts$',","'\\\\.ts$',")
m('설정 오류: 없는 severity',C,"severity: 'error'","severity: 'errorr'")
m('설정 오류: 문법',C,"  forbidden: [\n","  forbidden: [[\n")
m('설정 오류: 정규식',C,"to: { path: '^apps/web/src/routes/' }","to: { path: '^apps/web/src/(routes/' }")
m('앱 이름을 적어 둠',J,".filter((entry) => entry.isDirectory())",".filter((entry) => ['web', 'bff', 'shared', 'design-guide'].includes(entry.name))")
m('종료 코드 % 256',J,"process.exitCode = 1","process.exitCode = result.exitCode % 256")
m('오류를 삼킴',J,"if (result.exitCode !== 0) process.exitCode = 1;","")

m('진입점도 막음',C,", pathNot: ['^apps/bff/src/contract\\\\.ts$']","")
last=[('제외: tsx',C,"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '\\\\.tsx$',"),
('제외: ts만',C,"'\\\\.gen\\\\.ts$',","'\\\\.gen\\\\.ts$', '[a-z0-9]\\\\.ts$',"),
('진입점: features에서만 허용',C,"from: { path: '^apps/web/' }","from: { path: '^apps/web/', pathNot: ['^apps/web/src/features/'] }")]
src=open(C).read()
for x in re.finditer(r"name: '([^']+)',.*?\n      to: \{ ",src,re.S):
    last.append(('타입만 허용: '+x.group(1),C,x.group(0),x.group(0)+"dependencyTypesNot: ['type-only'], "))
muts={'last':last,'design':design,'own':own}[mode]
env=dict(os.environ,CI='true')
def sh(c): 
    p=subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace',env=env);return p.returncode,p.stdout+p.stderr
missed=0
for k,(name,f,o,w) in enumerate(muts):
    if k%n!=i: continue
    s=open(f).read()
    assert o in s,(name,o)
    open(f,'w').write(s.replace(o,w,1))
    l,lo=sh('bun run lint:deps'); t0=time.time(); t,to=sh('bun test ./scripts/lint-deps.test.ts'); dt=time.time()-t0
    fails=re.findall(r'^\(fail\) .*',to,re.M)
    if t==0: missed+=1
    print(f"## [{mode}] {'잡음' if t else '놓침'} {name} | lint {l} test {t} fails {len(fails)} {dt:.1f}s | {fails[0][:130] if fails else to.strip()[-160:]!r}",flush=True)
    if '설정 오류' in name: print(lo[-700:]); 
    open(f,'w').write(s)
print('missed',missed)
print(sh('ls -d /tmp/lint-deps-* ; git status --short')[1])
