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
('필터: 상태 조건을 뺌',[pat(S,'')]),
('필터: 경로 조건을 뺌',[pat(' && ($.path = \\"/ready\\")','')]),
('필터: 200 대신 503',[pat('200','503')]),
('필터: /health를 셈',[pat('/ready','/health')]),
('필터: &&를 ||로',[pat('&&','||')]),
('필터: 200을 글자로',[pat('200','\\"200\\"')]),
('필터와 tftest를 함께: 상태 조건을 뺌',both(S,'')),
('필터와 tftest를 함께: 경로 조건을 뺌',both(' && ($.path = \\"/ready\\")','')),
('필터와 tftest를 함께: status를 statusCode로',both('$.status','$.statusCode')),
('필터와 tftest를 함께: path를 url로',both('$.path','$.url')),
('필터와 tftest를 함께: 200을 글자로',both('200','\\"200\\"')),
('필터와 tftest를 함께: 이름을 http_request로',both('\\"request\\"','\\"http_request\\"')),
('지표: 기본값 0을 뺌',[last(A,'    default_value = "0"\n','')]),
('지표: 다른 로그 그룹',[last(A,'log_group_name = aws_cloudwatch_log_group.containers.name','log_group_name = "other"')]),
('경보: 소식 없음을 정상으로',[last(A,'"breaching"','"notBreaching"')]),
('경보: 소식 없음을 그대로',[last(A,'"breaching"','"missing"')]),
('경보: 1분만 봄',[r(A,'evaluation_periods  = 5','evaluation_periods  = 1')]),
('경보: 한 주기를 5분으로',[r(A,'period              = 60\n','period              = 300\n')]),
('경보: 다섯 중 하나만 나빠도',[r(A,'evaluation_periods  = 5\n','evaluation_periods  = 5\n  datapoints_to_alarm = 1\n')]),
('경보: 미끄러지는 창',[last(A,WIN,'')]),
('경보: 다른 지표',[r(A,'log_metric_filter.bff_ready.metric_transformation','log_metric_filter.audit_retention_finished.metric_transformation')]),
('경보: 풀린 것을 안 알림',[last(A,OK,'')]),
('경보: 울린 것을 안 알림',[last(A,'  alarm_actions = [aws_sns_topic.operations_alerts.arn]\n','')]),
('경보: 조치를 끔',[r(A,'-bff-not-ready"\n','-bff-not-ready"\n  actions_enabled   = false\n')]),
('경보: 48시간 기다림을 더함',[last(A,OK,OK+'\n  warm_up_configuration {\n    warm_up_period_duration_in_minutes              = 2880\n    only_start_evaluating_after_warm_up_period_ends = true\n  }\n')]),
('정책: 새 경보를 안 넣음',[r(A,'        aws_cloudwatch_metric_alarm.bff_not_ready.arn,\n','')]),
('정책: 옛 경보를 뺌',[r(A,'        aws_cloudwatch_metric_alarm.audit_retention_overdue.arn,\n','')]),
('BFF: 줄 이름을 바꿈',[r(L,"log.info('request', {","log.info('http_request', {")]),
('BFF: path를 url로',[r(L,'path: c.req.path','url: c.req.path')]),
('BFF: status를 statusCode로',[r(L,'status: c.res.status','statusCode: c.res.status')]),
('BFF: status를 글자로',[r(L,'status: c.res.status','status: String(c.res.status)')]),
('BFF: 준비 점검을 로그에서 뺌',[r(L,"    log.info('request', {","    if (c.req.path !== '/ready') log.info('request', {")]),
('BFF: 실패한 점검만 남김',[r(L,"    log.info('request', {","    if (c.req.path !== '/ready' || c.res.status !== 200) log.info('request', {")]),
('BFF: 준비 안 됨도 200으로 답함',[r(P,'report.ready ? 200 : 503','200')]),
('BFF: production에서 요청 로그를 끔',[r(C,"logRequests: nodeEnv !== 'test'","logRequests: nodeEnv === 'development'")]),
]
def sh(c): return subprocess.run(['timeout','300','bash','-c',c],capture_output=True,text=True,errors='replace')
k=int(sys.argv[1])
for name,edits in M[:1]+M[1:][k::5]:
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
