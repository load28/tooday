import subprocess,sys
I='apps/bff/src/index.ts'
M=[('세션 컷오프 캐시의 로거',"sessionCutoffCache, { logger });","sessionCutoffCache);"),
('비밀번호 해시 동시성 제한',"new SqlUserStore(db, passwordHasher)","new SqlUserStore(db)"),
('이전 서명 키',"  previousSecret: config.jwtSecretPrevious,\n",""),
('동시 갱신 유예',"  reuseGraceMs: config.refreshReuseGraceMs,\n",""),
('예상 Pod 수',"  expectedReplicas: runtime.expectedReplicas,\n",""),
('업무 쿼터',"new SqlTaskStore(db, config.quotas.tasksPerUser)","new SqlTaskStore(db)"),
('프로젝트 쿼터',"new SqlProjectStore(db, config.quotas.projectsPerUser)","new SqlProjectStore(db)")]
part=int(sys.argv[2]); parts=int(sys.argv[3])
old=open(I).read()
for i,(n,a,b) in enumerate(M):
    if i%parts!=part: continue
    assert a in old,n
    open(I,'w').write(old.replace(a,b,1))
    t=subprocess.run('cd apps/bff && bun run typecheck 2>&1',shell=True,capture_output=True,text=True)
    errs=[l[:140] for l in t.stdout.splitlines() if 'error TS' in l]
    line=f"타입 검사 {'잡음 '+' ## '.join(errs[:2]) if t.returncode else '통과'}"
    if sys.argv[1]=='main' and not t.returncode:
        r=subprocess.run('scripts/ci/bff-test-no-skip.sh 2>&1',shell=True,capture_output=True,text=True)
        f=[l[:120] for l in r.stdout.splitlines() if l.startswith('(fail)')]
        line+=f" | BFF 테스트 {'잡음' if r.returncode else '모두 통과'} {f[:3]}"
    print(n,'를 index.ts에서 뺌:',line,flush=True)
open(I,'w').write(old)
