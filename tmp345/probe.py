import os,re,subprocess,shutil,glob,sys
S='apps/web/src/'
NEW=open('.dependency-cruiser.cjs').read(); OLD=open('tmp345/main.cjs').read()
def m(a,b,src=NEW):
    assert src.count(a)==1,(a,src.count(a)); return src.replace(a,b)
F="from: { path: '^apps/web/src/[^/]+/', pathNot: ['^apps/web/src/(app|routes)/'] }"
T="to: { path: '^apps/web/src/app/' }"
i=NEW.index("    {\n      name: 'web-app-only-from-assembly'"); j=NEW.index("    {\n      name: 'no-circular'")
SETS={
 'main':OLD,'T345':NEW,
 'from=features':m(F,"from: { path: '^apps/web/src/features/' }"),
 'from=features+entities':m(F,"from: { path: '^apps/web/src/(features|entities)/' }"),
 'from=one-level-only':m("src/[^/]+/', pathNot","src/[^/]+/[^/]+$', pathNot"),
 'from=src-all':m("src/[^/]+/', pathNot","src/', pathNot"),
 'pathNot-no-routes':m("(app|routes)/'] }","app/'] }"),
 'pathNot-no-app':m("(app|routes)/'] }","routes/'] }"),
 'pathNot-no-slash':m("(app|routes)/'] }","(app|routes)'] }"),
 'to=old-names':m(T,"to: { path: '^apps/web/src/app/(trpc|bff-fetch|refresh-session|ssr-headers)' }"),
 'to-no-slash':m(T,"to: { path: '^apps/web/src/app' }"),
 'to=ts-only':m(T,"to: { path: '^apps/web/src/app/.*\\\\.ts$' }"),
 'severity=warn':m("name: 'web-app-only-from-assembly',\n      severity: 'error'","name: 'web-app-only-from-assembly',\n      severity: 'warn'"),
 'no-new-rule':NEW[:i]+NEW[j:],
 'ui-no-trpc-lib':m("|@trpc/)","" + ")"),
 'entities-no-routes':m("'^apps/web/src/(features|routes)/'","'^apps/web/src/features/'"),
 'precompile-off':m('tsPreCompilationDeps: true','tsPreCompilationDeps: false'),
}
apps=sorted(f for f in os.listdir(S+'app') if not re.search(r'\.test\.',f))
probes={}
def put(path,code): probes[path]=code
BLOCK={'features':'features/tasks/','entities':'entities/task/','shared':'shared/','shared-ui':'shared/ui/','styles':'styles/','new':'newdir/','new-deep':'newdir/a/b/','app-like':'app-tools/','routes-like':'routes2/'}
ALLOW={'routes':'routes/-','routes-app':'routes/_app/-','src-root':'','app':'app/'}
def spec(f): return '@/app/'+re.sub(r'(\.d)?\.tsx?$','',f) if not f.endswith(('.css','.d.ts')) else '@/app/'+f
for g,d in {**BLOCK,**ALLOW}.items():
    for n,f in enumerate(apps): put(f'{S}{d}p345{g}-all{n:02d}.ts',f"import '{spec(f)}';\n")
FORMS={
 'typeimport':"import type { TrpcContext } from '@/app/trpc';\nexport type X = TrpcContext;\n",
 'inlinetype':"import { type TrpcContext } from '@/app/trpc';\nexport type X = TrpcContext;\n",
 'typeexpr':"export type X = import('@/app/trpc').TrpcContext;\n",
 'typeofexpr':"export type X = typeof import('@/app/trpc');\n",
 'reexport':"export { createTrpc } from '@/app/trpc';\n",
 'reexportstar':"export * from '@/app/trpc';\n",
 'reexporttype':"export type { TrpcContext } from '@/app/trpc';\n",
 'dynamic':"export const x = () => import('@/app/trpc');\n",
 'dynamictpl':"export const x = () => import(`@/app/trpc`);\n",
 'withext':"import { createTrpc } from '@/app/trpc.ts';\nexport const x = createTrpc;\n",
 'cssurl':"import css from '@/app/global.css?url';\nexport const x = css;\n",
 'relative':None,
}
for g,d in {**BLOCK,**ALLOW}.items():
    for k,c in FORMS.items():
        rel=os.path.relpath(S+'app/trpc',os.path.dirname(S+d+'x')); rel=rel if rel.startswith('.') else './'+rel
        put(f'{S}{d}p345{g}-form-{k}.ts',c or f"import {{ createTrpc }} from '{rel}';\nexport const x = createTrpc;\n")
    t="import { createTrpc } from '@/app/trpc';\nexport const x = createTrpc;\n"
    for k,e in {'tsx':'.tsx','fixture':'.fixture.ts','stylex':'.stylex.ts','TEST':'.test.ts','GEN':'.gen.ts'}.items(): put(f'{S}{d}p345{g}-file-{k}{e}',t)
    put(f'{S}{d}p345{g}-ok-sibling.ts',"import '@/app-tools/target';\n")
put(S+'app-tools/target.ts','export const a = 1;\n')
KEEP={
 'entities>features':('entities/task/','@/features/tasks/p345-t'),'entities>routes':('entities/task/','@/routes/-p345-t'),
 'entities>entities':('entities/task/','@/entities/auth/p345-t'),
 'app>entities':('app/','@/entities/task/ports'),'app>features':('app/','@/features/tasks/p345-t'),'app>routes':('app/','@/routes/-p345-t'),
 'shared>entities':('shared/','@/entities/task/ports'),'shared>features':('shared/','@/features/tasks/p345-t'),'shared>routes':('shared/','@/routes/-p345-t'),
 'features>routes':('features/tasks/','@/routes/-p345-t'),'features>feature':('features/tasks/','@/features/auth/p345-t'),
 'features>server-cache':('features/tasks/','@/entities/task/server-cache'),
 'features>trpc-lib':('features/tasks/','@trpc/client'),'features>react-query':('features/tasks/','@tanstack/react-query'),'features>query-db':('features/tasks/','@tanstack/query-db-collection'),
 'VIA-features>router':('features/tasks/','@/router'),'VIA-shared>src-root':('shared/','@/p345-reexport'),
}
for p in ['features/tasks/p345-t','features/auth/p345-t','routes/-p345-t','entities/auth/p345-t']: put(S+p+'.ts','export const a = 1;\n')
put(S+'p345-reexport.ts',"export * from '@/app/trpc';\n")
for k,(d,t) in KEEP.items(): put(f"{S}{d}p345keep-{k.replace('>','_')}.ts",f"import type * as x from '{t}';\nexport type Y = typeof x;\n")
def run():
    shutil.rmtree('node_modules/.cache/dependency-cruiser',ignore_errors=True)
    r=subprocess.run(['node','scripts/lint-deps.mjs'],capture_output=True,text=True,env={**os.environ,'NO_COLOR':'1'})
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    return r.returncode,o,re.findall(r'(error|warn) ([\w-]+): (\S+)(?: → (\S+))?',o)
k,n=map(int,sys.argv[1].split('/')); SETS=dict(list(SETS.items())[k::n])
print('## 코드 그대로')
for n,c in SETS.items():
    open('.dependency-cruiser.cjs','w').write(c); rc,o,v=run()
    print(f'{n}: exit {rc}, 위반 {len(v)}',sorted({(a,b,x.replace(S,"")) for a,b,x,_ in v})[:3]); 
    if not v: print('   ',[l for l in o.splitlines() if 'violations' in l or 'rror' in l])
for p,c in probes.items():
    os.makedirs(os.path.dirname(p),exist_ok=True); assert not os.path.exists(p),p; open(p,'w').write(c)
print('## 탐침',len(probes),'개, app 파일',len(apps),apps)
for n,c in SETS.items():
    open('.dependency-cruiser.cjs','w').write(c); rc,o,v=run()
    hit={}
    for sev,rule,fr,to in v: hit.setdefault(fr,set()).add(rule if sev=='error' else 'warn:'+rule)
    print(f'\n### {n}: exit {rc}, 위반 {len(v)}')
    if n=='T345': print('  예:',[x for x in v if 'typeimport' in x[2]][:2])
    for g,d in {**BLOCK,**ALLOW}.items():
        b=f'{S}{d}p345{g}-'
        al=[f for k,f in enumerate(apps) if f'{b}all{k:02d}.ts' in hit]
        miss=[f for f in apps if f not in al]
        fo=[k for k in FORMS if f'{b}form-{k}.ts' in hit]
        fi=[k for k,e in {'tsx':'.tsx','fixture':'.fixture.ts','stylex':'.stylex.ts','TEST':'.test.ts','GEN':'.gen.ts'}.items() if f'{b}file-{k}{e}' in hit]
        rules=sorted({r for f,s in hit.items() if f.startswith(b) for r in s})
        print(f'  {g}: 파일 {len(al)}/{len(apps)}'+(f' 놓침 {miss}' if 0<len(miss)<6 else '')+f', 모양 {len(fo)}/{len(FORMS)}'+(f' 놓침 {[k for k in FORMS if k not in fo]}' if fo and len(fo)<len(FORMS) else '')+f', 종류 {fi}, app-tools {"막음" if b+"ok-sibling.ts" in hit else "통과"} {rules}')
    print('  유지:',{k:sorted(hit.get(f"{S}{d}p345keep-{k.replace('>','_')}.ts",[])) for k,(d,t) in KEEP.items()})
