import re,sys
def sub(p,a,b):
    s=open(p).read(); assert s.count(a)==1,(p,a,s.count(a)); open(p,'w').write(s.replace(a,b))
B='apps/bff/src/'
if sys.argv[1]=='redis':
    p=B+'index.test.ts'; s=open(p).read(); i=s.index("it('세 정리는 저마다"); a="DATABASE_URL: pgAppTestUrl }"; assert s[i:].count(a)==1
    open(p,'w').write(s[:i]+s[i:].replace(a,"DATABASE_URL: pgAppTestUrl, REDIS_URL: '' }"))
else:
    def names(p,head,opts,name,sig=''):
        s=open(p).read(); a="  it('실행 래퍼를 빠뜨리면 컴파일에서 거부한다 (T282)'"; assert s.count(a)==1
        t=f"  it('실행 래퍼에 자기 작업 이름을 넘긴다', async () => {{\n    const names: string[] = [];\n    const runJob = async (name: string) => {{\n      names.push(name);\n    }};\n    {head}({{ {opts}, runJob }}).stop();\n    expect(names).toEqual(['{name}']);\n  }});\n\n"
        open(p,'w').write(s.replace(a,t+a))
    names(B+'modules/auth/refresh-token-sweeper.test.ts','startRefreshTokenSweep','store: fakeStore(async () => 0), logger: fakeLogger().logger','refresh-token-sweep')
    names(B+'modules/task/tombstone-sweeper.test.ts','startTombstoneSweep','logger: recordingLogger().logger, pruner: { pruneTombstones: async () => ({ tasks: 0, projects: 0 }) }','tombstone-sweep')
    names(B+'platform/db/audit-retention.test.ts','startAuditRetention','db: await testDatabase(), logger: recordingLogger().logger','audit-retention')
