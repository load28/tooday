import re, subprocess, sys
R='apps/bff/src/platform/db/audit-retention.ts'; RT='apps/bff/src/platform/db/audit-retention.test.ts'
A='deploy/terraform/alarms.tf'; AT='deploy/terraform/tests/alarms.tftest.hcl'
LOG="      logger.info(finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', { deleted });\n"
SKIP=[(R,"    runJob,\n    work: async () => {","    runJob: async (name, job) => {\n      let result = { deleted: 0, finished: true };\n      await runJob(name, async () => {\n        result = await pruneInBatches();\n      });\n      logger.info(result.finished ? 'audit_events_pruned' : 'audit_events_prune_unfinished', { deleted: result.deleted });\n      await Promise.resolve(job);\n    },\n    work: async () => {")]
NEWT=[(RT,"  it('지우지 못하면 오류를 남기고 행은 그대로다'","""  it('다른 곳이 돌고 있어 건너뛰면 끝났다고 남기지 않는다', async () => {
    const db = await testDatabase();
    const { logger, lines } = recordingLogger();
    const job = startAuditRetention({ db, logger, runJob: async () => {}, intervalMs: 60_000 });
    await job.runNow();
    job.stop();

    expect(lines).toEqual([]);
  });

  it('지우지 못하면 오류를 남기고 행은 그대로다'""")]
KMS=[(A,'  name = "${local.name}-operations-alerts"\n','  name              = "${local.name}-operations-alerts"\n  kms_master_key_id = "alias/aws/sns"\n')]
FIL=[(A,'  endpoint  = each.value\n','  endpoint  = each.value\n  filter_policy = jsonencode({ severity = ["high"] })\n')]
NEWA=[(AT,'''  assert {
    condition = {
      for key, subscription in''','''  assert {
    condition     = aws_sns_topic.operations_alerts.kms_master_key_id == null
    error_message = "KMS"
  }

  assert {
    condition = {
      for key, subscription in'''),
 (AT,'key => [subscription.topic_arn, subscription.protocol, subscription.endpoint]','key => [subscription.topic_arn, subscription.protocol, subscription.endpoint, subscription.filter_policy]'),
 (AT,'"email", "first@example.com"]','"email", "first@example.com", null]'),(AT,'"email", "second@example.com"]','"email", "second@example.com", null]')]
BFF=[('base',[]),('건너뛴 Pod도 끝났다고 남기기',SKIP)]
TF=[('base',[]),('KMS',KMS),('FILTER',FIL),
 ('ARN',[(A,'  arn    = aws_sns_topic.operations_alerts.arn\n','  arn    = "${aws_sns_topic.operations_alerts.arn}-other"\n')]),
 ('UNIT',[(A,'  statistic           = "Sum"\n','  statistic           = "Sum"\n  unit                = "Count"\n')]),
 ('사흘 중 하루',[(A,'  evaluation_periods  = 3\n','  evaluation_periods  = 3\n  datapoints_to_alarm = 1\n')]),
 ('차원',[(A,'  statistic           = "Sum"','  dimensions          = { Pod = "x" }\n  statistic           = "Sum"')]),
 ('조치 끄기',[(A,'  alarm_actions = [','  actions_enabled = false\n  alarm_actions = [')]),
 ('정책 동작 모두',[(A,'"sns:Publish"','"sns:*"')]),
 ('재전송 큐',[(A,'  endpoint  = each.value\n','  endpoint  = each.value\n  redrive_policy = jsonencode({ deadLetterTargetArn = "arn:aws:sqs:ap-northeast-2:111122223333:x" })\n')]),
]
M,cmd={'bff':(BFF,'cd apps/bff && bun test src/platform/db/audit-retention.test.ts src/index.test.ts'),
 'tf':(TF,'cd deploy/terraform && terraform test -no-color -filter=tests/alarms.tftest.hcl')}[sys.argv[1]]
for name,edits in M:
    saved={}
    for f,a,b in edits:
        s=open(f).read(); saved.setdefault(f,s)
        if a not in s: print('MISS',name,f); continue
        open(f,'w').write(s.replace(a,b))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    for f,s in saved.items(): open(f,'w').write(s)
    fails=re.findall(r'\(fail\) (.{0,110})',o)+re.findall(r'(Error: .{0,120})',o)
    print(f'[{name}] {"PASS(survived)" if r.returncode==0 else "FAIL(caught)"} {list(dict.fromkeys(fails))[:5]}',flush=True)
    if 'base' in name: print(o[-3000:] if r.returncode else o[-300:])
