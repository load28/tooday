import subprocess,re,sys
A='deploy/terraform/alarms.tf'; T='deploy/terraform/tests/alarms.tftest.hcl'; L='apps/bff/src/platform/logging.ts'; P='apps/bff/src/app.ts'; C='apps/bff/src/platform/config.ts'
def r(f,o,n): return (f,o,n)
def last(f,o,n): return (f,('last',o),n)
PAT='($.message = \\"request\\") && ($.path = \\"/ready\\") && ($.status = 200)'
def pat(o,n): return r(A,PAT,PAT.replace(o,n))
def both(o,n): return [r(A,PAT,PAT.replace(o,n)),r(T,PAT,PAT.replace(o,n))]
S=' && ($.status = 200)'
OK='  ok_actions    = [aws_sns_topic.operations_alerts.arn]\n'
WIN='  evaluation_window {\n    wall_clock_window {\n      timezone = "UTC"\n    }\n  }\n\n'
M=[
('바꾸지 않음',[]),
('경보: SampleCount(0도 셈)',[last(A,'"Sum"','"SampleCount"')]),
('경보: threshold 0',[last(A,'threshold           = 1','threshold           = 0')]),
('경보: 1 이하도 나쁨',[last(A,'"LessThanThreshold"','"LessThanOrEqualToThreshold"')]),
('경보: 다른 namespace',[last(A,'  namespace           = local.name','  namespace           = "other"')]),
('경보: 차원을 더함',[r(A,'-bff-not-ready"\n','-bff-not-ready"\n  dimensions        = { Pod = "bff" }\n')]),
('경보: 다섯 중 넷',[r(A,'evaluation_periods  = 5\n','evaluation_periods  = 5\n  datapoints_to_alarm = 4\n')]),
('지표: 기본값 1',[last(A,'default_value = "0"','default_value = "1"')]),
('지표: 값 0',[last(A,'value         = "1"','value         = "0"')]),
('필터와 tftest를 함께: 200 이상',both('$.status = 200','$.status >= 200')),
('필터와 tftest를 함께: &&를 ||로',both('&&','||')),
('BFF: 필드를 한 겹 안으로',[r(L,"log.info('request', {","log.info('request', { nested: JSON.stringify({"),r(L,"Math.round((performance.now() - startedAt) * 10) / 10,\n    });","Math.round((performance.now() - startedAt) * 10) / 10,\n    }) });")]),
('BFF: 200인 준비 점검을 열에 하나만 남김',[r(L,"    log.info('request', {","    if (c.req.path !== '/ready' || c.res.status !== 200 || Math.random() < 0.1) log.info('request', {")]),
('BFF: /ready를 /readyz로',[r(P,"app.get('/ready',","app.get('/readyz',")]),
]
def sh(c): return subprocess.run(['timeout','300','bash','-c',c],capture_output=True,text=True,errors='replace')
for name,edits in M:
    saved={}
    for f,o,n in edits:
        s=open(f).read(); saved.setdefault(f,s)
        if isinstance(o,tuple):
            o=o[1]; i=s.rfind(o); assert i>=0,(name,o); s=s[:i]+n+s[i+len(o):]
        else:
            assert s.count(o)==1,(name,s.count(o)); s=s.replace(o,n)
        open(f,'w').write(s)
    v=sh('cd deploy/terraform && terraform validate -no-color')
    t=sh('cd deploy/terraform && terraform test -no-color -filter=tests/alarms.tftest.hcl')
    b=sh('cd apps/bff && bun test src/index.test.ts src/platform/config.test.ts -t "준비 경보|logRequests"')
    c=sh('cd apps/bff && ../../node_modules/.bin/tsc --noEmit -p .') if any(f.startswith('apps') for f,_,_ in edits) else None
    npass=re.search(r'(\d+) pass',b.stdout+b.stderr)
    print(f"M| {name} | validate {'ok' if v.returncode==0 else 'FAIL'} | tftest {'ok' if t.returncode==0 else 'FAIL'} | bff {'ok' if b.returncode==0 else 'FAIL'} ({npass and npass[1]} pass) | tsc {'-' if c is None else 'ok' if c.returncode==0 else 'FAIL'}",flush=True)
    if not edits and (v.returncode or t.returncode or b.returncode): print((v.stdout+v.stderr+t.stdout+t.stderr+b.stdout+b.stderr)[-6000:])
    if v.returncode: print('   ',(v.stdout+v.stderr)[-400:])
    for f,s in saved.items(): open(f,'w').write(s)
