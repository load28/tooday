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
NEWA=[(AT,"""  assert {
    condition = {
      for key, subscription in""","""  assert {
    condition     = aws_sns_topic.operations_alerts.kms_master_key_id == null && aws_sns_topic_policy.operations_alerts.arn == aws_sns_topic.operations_alerts.arn
    error_message = "TOPIC ${jsonencode(aws_sns_topic.operations_alerts)}"
  }

  assert {
    condition     = alltrue([for s in aws_sns_topic_subscription.operations_alerts_email : s.filter_policy == null])
    error_message = "FILTER ${jsonencode(aws_sns_topic_subscription.operations_alerts_email)}"
  }

  assert {
    condition = {
      for key, subscription in"""),
 (AT,"      every_day_counts    = aws_cloud","      unit                = aws_cloudwatch_metric_alarm.audit_retention_overdue.unit == null\n      every_day_counts    = aws_cloud"),
 (AT,"      every_day_counts    = true","      unit                = true\n      every_day_counts    = true")]
BFF=[('base',[]),('fixed-base',NEWT),
 ('건너뛴 Pod도 끝났다고 남기기',SKIP),('건너뛴 Pod도 끝났다고 남기기 + 제안 테스트',SKIP+NEWT),
 ('첫 배치 뒤 언제나 끝났다고 보기',[(R,'deletedInBatch < batchSize','deletedInBatch <= batchSize')]),
 ('빈 배치가 나와야 끝났다고 보기',[(R,'deletedInBatch < batchSize','deletedInBatch === 0')]),
 ('지우기 전에 끝났다고 남기기',[(R,'      const { deleted, finished } = await pruneInBatches();\n',"      logger.info('audit_events_pruned', { deleted: 0 });\n      const { deleted, finished } = await pruneInBatches();\n")]),
 ('0건이면 warn',[(R,'logger.info(finished',"logger[deleted > 0 ? 'info' : 'warn'](finished")]),
]
ARN=[(A,'  arn    = aws_sns_topic.operations_alerts.arn\n','  arn    = "${aws_sns_topic.operations_alerts.arn}-other"\n')]
UNIT=[(A,'  statistic           = "Sum"\n','  statistic           = "Sum"\n  unit                = "Count"\n')]
TF=[('fixed-base',NEWA),('KMS',KMS+NEWA),('FILTER',FIL+NEWA),('ARN',ARN+NEWA),('UNIT',UNIT+NEWA)]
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
    if 'base' in name: print(o[-9000:] if r.returncode else o[-300:])
