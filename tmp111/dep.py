import subprocess,os,re,sys,glob
W='apps/web/src/'
targets=[f for f in sorted(glob.glob(W+'app/*')) if '.test.' not in f]
froms={'features':'features/today','entities':'entities/task','shared':'shared','shared/ui':'shared/ui','styles':'styles','새 폴더':'widgets','app':'app','routes':'routes/_app','src 바로 아래':'.'}
def run():
    r=subprocess.run('node scripts/lint-deps.mjs',shell=True,capture_output=True,text=True)
    return r.returncode,r.stdout+r.stderr
def table(label):
    rc,out=run(); print(f'## [{label}] 지금 코드: exit {rc}', '' if rc==0 else out[-600:])
    for name,d in froms.items():
        made=[]
        for t in targets:
            base=os.path.basename(t); q='?url' if t.endswith('.css') else ''
            mod=re.sub(r'\.tsx?$','',base)
            dd=os.path.normpath(W+d); os.makedirs(dd,exist_ok=True)
            f=f'{dd}/zzprobe-{re.sub(r"[^a-z0-9]","-",base)}.ts'
            open(f,'w').write(f"import * as probe from '@/app/{mod}{q}';\nexport const used = probe;\n"); made.append((f,base))
        rc,out=run()
        hit={b for f,b in made if re.search(re.escape(f)+r'\s*→',out) or re.search(r'error \S+: '+re.escape(f),out)}
        rules=sorted(set(re.findall(r'error (\S+): \S*zzprobe',out)))
        print(f'## [{label}] {name}에서 app {len(made)}개를 가져오면 막힘 {len(hit)} {rules}', '빠짐 '+' '.join(sorted(b for _,b in made if b not in hit)) if 0<len(hit)<len(made) else '')
        for f,_ in made: os.remove(f)
    if os.path.isdir(W+'widgets'): os.rmdir(W+'widgets')
    for kind,src in {'import type':"import type { TrpcContext } from '@/app/trpc';\nexport type A = TrpcContext;\n",'동적 import':"export const a = () => import('@/app/task-events');\n",'상대 경로':"import { bffUrl } from '../../app/task-events';\nexport const a = bffUrl;\n",'다시 내보내기':"export * from '@/app/session-cookies';\n"}.items():
        f=W+'features/today/zzprobe.ts'; open(f,'w').write(src); rc,out=run(); os.remove(f)
        print(f'## [{label}] features에서 {kind}: exit {rc}')
    # 반대 방향
    for a,b in [('app','@/entities/task/status'),('app','@/features/today/week'),('shared','@/entities/task/status'),('entities/task','@/features/today/week'),('entities/task','@/routes/-known-user'),('features/today','@/routes/-known-user'),('features/today','@trpc/client'),('features/today','@tanstack/react-query')]:
        f=W+a+'/zzprobe.ts'; open(f,'w').write(f"import * as p from '{b}';\nexport const a = p;\n"); rc,out=run(); os.remove(f)
        print(f'## [{label}] {a} → {b}: exit {rc}', sorted(set(re.findall(r'error (\S+): ',out))))
table('main'); subprocess.run('git apply --index tmp111/T345.diff',shell=True,check=True); table('T345')
