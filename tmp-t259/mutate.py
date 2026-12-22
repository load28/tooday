import re, subprocess, sys
R='apps/bff/src/platform/db/audit-retention.ts'; RT='apps/bff/src/platform/db/audit-retention.test.ts'; IT='apps/bff/src/index.test.ts'
A='deploy/terraform/alarms.tf'; AT='deploy/terraform/tests/alarms.tftest.hcl'; V='deploy/terraform/variables.tf'
N='audit_events_pruned'
BFF=[
 ('base',[]),
 ('지운 것이 있을 때만 남기기',[(R,'      logger.info(finished','      if (deleted > 0) logger.info(finished')]),
 ('밀려도 끝났다고 남기기',[(R,'return { deleted, finished: false }','return { deleted, finished: true }')]),
 ('끝나도 밀렸다고 남기기',[(R,'return { deleted, finished: true }','return { deleted, finished: false }')]),
 ('밀리면 아무것도 안 남기기',[(R,"      logger.info(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', { deleted });","      if (finished) logger.info('audit_events_pruned', { deleted });")]),
 ('지운 수를 마지막 배치만',[(R,'deleted += deletedInBatch','deleted = deletedInBatch')]),
 ('실패해도 끝났다고 남기기',[(R,'const { deleted, finished } = await pruneInBatches();','const { deleted, finished } = await pruneInBatches().catch(() => ({ deleted: 0, finished: true }));')]),
 ('앱 이름만 바꾸기',[(R,f"'{N}'","'audit_events_prune_finished'")]),
 ('앱과 앱 단위 테스트의 이름을 함께 바꾸기',[(R,f"'{N}'","'audit_events_prune_finished'"),(RT,f"'{N}'","'audit_events_prune_finished'")]),
 ('앱과 앱 테스트 전부의 이름을 함께 바꾸기',[(R,f"'{N}'","'audit_events_prune_finished'"),(RT,f"'{N}'","'audit_events_prune_finished'"),(IT,N,'audit_events_prune_finished')]),
 ('Terraform과 그 테스트의 이름을 함께 바꾸기',[(A,N,'audit_events_prune_finished'),(AT,N,'audit_events_prune_finished')]),
 ('Terraform과 그 테스트의 필드를 함께 바꾸기',[(A,'$.message','$.event'),(AT,'$.message','$.event')]),
 ('Terraform이 실패 줄을 세기',[(A,N,'audit_events_prune_failed'),(AT,N,'audit_events_prune_failed')]),
]
F='aws_cloudwatch_log_metric_filter.audit_retention_finished'
TF=[
 ('base',[]),
 ('실패 이벤트를 세기',[(A,N,'audit_events_prune_failed')]),
 ('0을 내지 않기',[(A,'    default_value = "0"\n','')]),
 ('없는 값을 그대로 두기',[(A,'"breaching"','"missing"')]),
 ('없는 값을 괜찮다고 보기',[(A,'"breaching"','"notBreaching"')]),
 ('하루만 보기',[(A,'evaluation_periods  = 3','evaluation_periods  = 1')]),
 ('사흘 중 하루만 없어도 울리기',[(A,'  evaluation_periods  = 3\n','  evaluation_periods  = 3\n  datapoints_to_alarm = 1\n')]),
 ('미끄러지는 창으로 보기',[(A,'  evaluation_window {\n    wall_clock_window {\n      timezone = "UTC"\n    }\n  }\n\n','')]),
 ('시간대를 비우기',[(A,'      timezone = "UTC"\n','')]),
 ('시간대를 서울로',[(A,'"UTC"','"Asia/Seoul"')]),
 ('기다리는 기간 빼기',[(A,'  warm_up_configuration {\n    warm_up_period_duration_in_minutes              = 2880\n    only_start_evaluating_after_warm_up_period_ends = true\n  }\n','')]),
 ('기다리는 기간을 일찍 끝내기',[(A,'    only_start_evaluating_after_warm_up_period_ends = true\n','')]),
 ('기다리는 기간을 하루로',[(A,'= 2880','= 1440')]),
 ('알리지 않기',[(A,'  alarm_actions = [aws_sns_topic.operations_alerts.arn]\n','')]),
 ('풀렸을 때 알리지 않기',[(A,'  ok_actions    = [aws_sns_topic.operations_alerts.arn]\n','')]),
 ('조치를 끄기',[(A,'  alarm_actions = [','  actions_enabled = false\n  alarm_actions = [')]),
 ('다른 지표를 보기',[(A,f'metric_name         = {F}.metric_transformation[0].name','metric_name         = "Other"')]),
 ('다른 네임스페이스를 보기',[(A,'  namespace           = local.name','  namespace           = "other"')]),
 ('있지도 않은 차원을 붙이기',[(A,'  statistic           = "Sum"','  dimensions          = { Pod = "x" }\n  statistic           = "Sum"')]),
 ('평균으로 보기',[(A,'"Sum"','"Average"')]),
 ('다른 로그 그룹',[(A,'log_group_name = aws_cloudwatch_log_group.containers.name','log_group_name = "/other"')]),
 ('누구나 보내기',[(A,'''    condition {
      test     = "ArnEquals"
      variable = "aws:SourceArn"
      values   = [aws_cloudwatch_metric_alarm.audit_retention_overdue.arn]
    }
''','')]),
 ('메일이 아닌 곳으로',[(A,'"email"','"email-json"')]),
 ('한 사람에게만 보내기',[(A,'for_each = var.operations_alert_emails','for_each = toset(slice(sort(var.operations_alert_emails), 0, 1))')]),
 ('받는 사람 검사 빼기',[(V,'length(var.operations_alert_emails) > 0','length(var.operations_alert_emails) >= 0')]),
 ('받는 사람 기본값을 비우기',[(V,'  type        = set(string)\n','  type        = set(string)\n  default     = []\n')]),
]
TF2=[TF[0]]+[t for t in TF if t[0] in ('사흘 중 하루만 없어도 울리기','있지도 않은 차원을 붙이기','한 사람에게만 보내기','미끄러지는 창으로 보기','기다리는 기간을 일찍 끝내기')]
TF2.append(('다른 다른 값 세기',[(A,'value         = "1"','value         = "$.deleted"')]))
R1=[('base',[]),('건너뛴 Pod도 끝났다고 남기기',[(R,"""    runJob,
    work: async () => {
      const { deleted, finished } = await pruneInBatches();
      logger.info(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', { deleted });
    },""","""    runJob: async (name) => {
      let result = { deleted: 0, finished: true };
      await runJob(name, async () => {
        result = await pruneInBatches();
      });
      logger.info(result.finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', { deleted: result.deleted });
    },
    work: async () => {},""")])]
TOPIC='  name = "${local.name}-operations-alerts"\n'; END='  endpoint  = each.value\n'
R2=[TF[0],
 ('토픽을 AWS 관리 키로 암호화',[(A,TOPIC,TOPIC+'  kms_master_key_id = "alias/aws/sns"\n')]),
 ('구독에 필터 정책',[(A,END,END+'  filter_policy = jsonencode({ a = ["b"] })\n')]),
 ('구독에 전달 정책',[(A,END,END+'  redrive_policy = jsonencode({ deadLetterTargetArn = "arn:aws:sqs:ap-northeast-2:111122223333:x" })\n')]),
 ('경보에 단위',[(A,'  statistic           = "Sum"','  unit                = "Count"\n  statistic           = "Sum"')]),
 ('정책을 다른 토픽에',[(A,'  arn    = aws_sns_topic.operations_alerts.arn','  arn    = "arn:aws:sns:ap-northeast-2:111122223333:other"')]),
 ('지표에 단위',[(A,'    default_value = "0"','    default_value = "0"\n    unit = "Count"')]),
]+[t for t in TF if t[0] in ('사흘 중 하루만 없어도 울리기','있지도 않은 차원을 붙이기','조치를 끄기','한 사람에게만 보내기','누구나 보내기')]
M,cmd={'r1':(R1,'cd apps/bff && bun test src/platform/db/audit-retention.test.ts'),'r2':(R2,'cd deploy/terraform && terraform test -no-color -filter=tests/alarms.tftest.hcl'),
 'tf2':(TF2,'cd deploy/terraform && terraform test -no-color -filter=tests/alarms.tftest.hcl'),
 'bff':(BFF,'cd apps/bff && bun test src/platform/db/audit-retention.test.ts src/index.test.ts'),
 'tf':(TF,'cd deploy/terraform && terraform test -no-color -filter=tests/alarms.tftest.hcl')}[sys.argv[1]]
shard,of=int(sys.argv[2]),int(sys.argv[3])
for i,(name,edits) in enumerate(M):
    if name!='base' and i%of!=shard: continue
    saved={}
    for f,a,b in edits:
        s=open(f).read(); saved.setdefault(f,s)
        if a not in s: print('MISS',name,f); continue
        open(f,'w').write(s.replace(a,b))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    for f,s in saved.items(): open(f,'w').write(s)
    fails=re.findall(r'\(fail\) (.{0,110})',o)+re.findall(r'(Error: .{0,80})',o)+re.findall(r'^.*?(지표가 .*|경보의 .*|알림 토픽.{0,40}|받을 메일.*)$',o,re.M)
    print(f'[{name}] {"통과" if r.returncode==0 else "잡힘"} {list(dict.fromkeys(fails))[:5]}',flush=True)
    if name=='base': print(o[-14000:] if r.returncode else o[-300:])
