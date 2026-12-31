A='deploy/terraform/alarms.tf'; L='apps/bff/src/platform/logging.ts'
TEST='''fail=0; (cd deploy/terraform; terraform fmt -check >/dev/null || echo fmt; terraform validate >/tmp/v 2>&1 || { echo "(fail) TYPE terraform validate"; exit 1; }; terraform test -filter=tests/alarms.tftest.hcl > /tmp/t 2>&1 || { grep -E "^. *(│ )?.*(않는다|바뀌었다|한다|다르다)" /tmp/t | sed 's/^/(fail) tf /'; echo "(fail) tf"; exit 1; }) || fail=1; (cd apps/bff; bunx=0; tsc --noEmit -p . >/tmp/ts 2>&1 || { echo "(fail) TYPE tsc"; exit 1; }; bun test src/index.test.ts -t "준비 경보" 2>&1 | grep -a "(fail)"; exit $((1 - ${PIPESTATUS[1]}))) || fail=1; exit $fail'''
P='pattern        = "{ ($.message = \\"request\\") && ($.path = \\"/ready\\") && ($.status = 200) }"'
MUTANTS=[
('상태 조건을 뺌(503도 셈)',A,P,P.replace(' && ($.status = 200)','')),
('200 대신 503',A,P,P.replace('200','503')),
('경로를 /health로',A,P,P.replace('/ready','/health')),
('경로 조건을 뺌',A,P,P.replace(' && ($.path = \\"/ready\\")','')),
('&&를 ||로',A,P,P.replace('&&','||')),
('200을 글자로',A,P,P.replace('= 200)','= \\"200\\")')),
('기본값 0을 뺌',A,('    name          = "BffReady"\n    namespace     = local.name\n    value         = "1"\n    default_value = "0"\n','    name      = "BffReady"\n    namespace = local.name\n    value     = "1"\n'),None),
('소식 없음을 정상으로',A,('  evaluation_periods  = 5\n  comparison_operator = "LessThanThreshold"\n  threshold           = 1\n  treat_missing_data  = "breaching"','  evaluation_periods  = 5\n  comparison_operator = "LessThanThreshold"\n  threshold           = 1\n  treat_missing_data  = "notBreaching"'),None),
('1분만 봄',A,'evaluation_periods  = 5','evaluation_periods  = 1'),
('한 번은 빠져도 됨(datapoints_to_alarm)',A,'  evaluation_periods  = 5\n','  evaluation_periods  = 5\n  datapoints_to_alarm = 1\n'),
('벽시계 창을 뺌',A,('  treat_missing_data  = "breaching"\n\n  evaluation_window {\n    wall_clock_window {\n      timezone = "UTC"\n    }\n  }\n\n  alarm_actions = [aws_sns_topic.operations_alerts.arn]\n  ok_actions    = [aws_sns_topic.operations_alerts.arn]\n}','  treat_missing_data  = "breaching"\n\n  alarm_actions = [aws_sns_topic.operations_alerts.arn]\n  ok_actions    = [aws_sns_topic.operations_alerts.arn]\n}'),None),
('토픽 정책에 새 경보를 안 넣음',A,'        aws_cloudwatch_metric_alarm.bff_not_ready.arn,\n',''),
('토픽 정책에서 옛 경보를 뺌',A,'        aws_cloudwatch_metric_alarm.audit_retention_overdue.arn,\n',''),
('경보가 다른 지표를 봄',A,'aws_cloudwatch_log_metric_filter.bff_ready.metric_transformation[0].name','aws_cloudwatch_log_metric_filter.audit_retention_finished.metric_transformation[0].name'),
('풀린 것을 안 알림',A,('  ok_actions    = [aws_sns_topic.operations_alerts.arn]\n}\n$END',''),None),
('울린 것을 안 알림',A,'  alarm_name        = "${local.name}-bff-not-ready"\n','  alarm_name        = "${local.name}-bff-not-ready"\n  actions_enabled   = false\n'),
('BFF 로그의 줄 이름을 바꿈',L,"log.info('request', {","log.info('http_request', {"),
('BFF 로그의 path를 url로',L,'path: c.req.path','url: c.req.path'),
('BFF 로그의 status를 글자로',L,'status: c.res.status','status: String(c.res.status)'),
('준비 점검을 로그에서 뺌',L,"    log.info('request', {","    if (c.req.path !== '/ready') log.info('request', {"),
]
MUTANTS=[m for m in MUTANTS if m[3] is not None or isinstance(m[2],tuple)]
MUTANTS=[m for m in MUTANTS if not(isinstance(m[2],tuple) and '$END' in m[2][0])]
