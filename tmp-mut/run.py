import subprocess, sys, re, os
from concurrent.futures import ThreadPoolExecutor
S='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/server-cache.ts'; T='apps/web/src/app/trpc.ts'
R='apps/bff/src/platform/db/audit-retention.ts'; A='deploy/terraform/alarms.tf'; V='deploy/terraform/variables.tf'
WEB=[
 ('base',S,'',''),
 ('같은 stamp도 반영',S,'stamp > (','stamp >= ('),
 ('삭제를 기억하지 않기',S,'for (const { id, stamp } of newer) stamps.set(id, stamp);',''),
 ('옛 삭제도 지우기',S,'refs.filter(isNewer)','[...refs]'),
 ('잊을 때 stamp를 남기기',S,'for (const id of held) stamps.delete(id);',''),
 ('지워진 행의 기억도 잊기',S,'for (const id of held) stamps','for (const id of ids) stamps'),
 ('떼어 낼 때 stamp 남기기',S,'      stamps.clear();\n',''),
 ('떼어 낼 때 있던 행 남기기',S,'      present.clear();\n',''),
 ('언제나 insert',S,"present.has(row.id) ? 'update' : 'insert'","'insert'"),
 ('행마다 따로 commit',S,'    sink.begin();\n    for (const write of writes) sink.write(write);\n    await sink.commit();','    for (const write of writes) { sink.begin(); sink.write(write); await sink.commit(); }'),
 ('시드를 넣지 않기',S,'void commit(seed.map(put));','void seed;'),
 ('범위 밖 새 태스크도 넣기',C,'!change.deleted && (taskRows.has(change.id) || wanted(change))','!change.deleted'),
 ('받아 둔 태스크의 변경을 버리기',C,'(taskRows.has(change.id) || wanted(change))','wanted(change)'),
 ('프로젝트 삭제의 stamp 버리기',C,'({ id, stamp: syncSeq })','({ id, stamp: 0 })'),
 ('프로젝트 변경의 stamp 버리기',C,'bySeq(syncSeq)(project)),','bySeq(0)(project)),'),
 ('프로젝트: 정리 뒤 늦은 스냅샷 받기',C,'if (!active) return;',''),
 ('태스크: 정리 뒤 늦은 스냅샷 받기',C,'if (scopes.get(scopeKey(entry.scope)) !== entry) return;\n      await','await'),
 ('resync에서 없는 태스크 안 빼기',C,'await taskRows.forget(staleTasks.map((row) => row.id));',''),
 ('resync에서 없는 프로젝트 안 빼기',C,'await projectRows.forget(projectRows.ids().filter((id) => !liveProjects.has(id)));',''),
 ('resync에서 forget 대신 삭제로 기억',C,'await taskRows.forget(staleTasks.map((row) => row.id));','await taskRows.remove(staleTasks.map((row) => ({ id: row.id, stamp: Number.POSITIVE_INFINITY })));'),
 ('prune에서 삭제로 기억',C,'void taskRows.forget(unused.map((task) => task.id)).catch(() => {});','void taskRows.remove(unused.map((task) => ({ id: task.id, stamp: Number.POSITIVE_INFINITY }))).catch(() => {});'),
 ('액션 중에도 prune',C,'if (pendingActions > 0) return;',''),
 ('부른 쪽의 취소를 버리기',T,'init.signal ? AbortSignal.any([init.signal, deadline]) : deadline','deadline'),
 ('취소 신호가 있으면 상한 없음',T,'init.signal ? AbortSignal.any([init.signal, deadline]) : deadline','init.signal ?? deadline'),
 ('refresh에 상한 없음',T,'res = await fetchBff(refreshUrl(), {',"res = await fetch(refreshUrl(), { credentials: 'include',"),
 ('첫 요청에 상한 없음',T,'const res = await fetchBff(input, init);',"const res = await fetch(input, { ...init, credentials: 'include' });"),
 ('다시 보내는 요청에 상한 없음',T,'  return fetchBff(input, init);\n}\n\nexport interface',"  return fetch(input, { ...init, credentials: 'include' });\n}\n\nexport interface"),
 ('쿠키를 싣지 않기',T,"credentials: 'include', signal","signal"),
]
BFF=[
 ('base',R,'',''),
 ('지운 것이 있을 때만 남기기',R,"      logger.info(finished","      if (deleted > 0) logger.info(finished"),
 ('밀려도 끝났다고 남기기',R,'return { deleted, finished: false }','return { deleted, finished: true }'),
 ('끝나도 밀렸다고 남기기',R,'return { deleted, finished: true }','return { deleted, finished: false }'),
 ('이벤트 이름 바꾸기',R,"'audit_events_pruned'","'audit_events_prune_finished'"),
]
D='deploy/terraform/data-stores.tf'; X='deploy/terraform/secrets.tf'
READ='ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string'; MADE='ephemeral.random_password.db_owner.result'; NUM='aws_secretsmanager_secret_version.db_owner.secret_string_wo_version'
OWNER=[
 ('base',D,'',''),
 ('RDS에 만든 값을 바로 주기',D,'password_wo         = '+READ,'password_wo         = '+MADE),
 ('bff-migrate에 만든 값을 바로 주기',X,READ,MADE),
 ('RDS의 번호 고정',D,'password_wo_version = '+NUM,'password_wo_version = 1'),
 ('bff-migrate의 번호 고정',X,'secret_string_wo_version = '+NUM,'secret_string_wo_version = 1'),
 ('읽을 버전을 정하지 않기',D,'  version_id = aws_secretsmanager_secret_version.db_owner.version_id\n',''),
 ('db-owner의 번호 고정',D,'secret_string_wo_version = var.db_owner_password_version','secret_string_wo_version = 1'),
]
TF=[
 ('base',A,'',''),
 ('실패 이벤트를 세기',A,'audit_events_pruned','audit_events_prune_failed'),
 ('0을 내지 않기',A,'    default_value = "0"\n',''),
 ('값이 없으면 그대로 두기',A,'treat_missing_data  = "breaching"','treat_missing_data  = "missing"'),
 ('하루만 보기',A,'evaluation_periods  = 3','evaluation_periods  = 1'),
 ('경보 뒤 알리지 않기',A,'  alarm_actions = [aws_sns_topic.operations_alerts.arn]\n',''),
 ('누구나 알림을 보내기',A,'''    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }''','''    principals {
      type        = "*"
      identifiers = ["*"]
    }'''),
 ('다른 로그 그룹',A,'aws_cloudwatch_log_group.containers.name','"other"'),
 ('받는 사람 검사 빼기',V,'length(var.operations_alert_emails) > 0','length(var.operations_alert_emails) >= 0'),
 ('기다리는 기간 빼기',A,'''
  warm_up_configuration {
    warm_up_period_duration_in_minutes = 2880
  }
''',''),
]
suite={'main':([('base',S,'','')],'cp tmp-mut/server-cache.main.ts '+C+' && cd apps/web && bunx vitest run src/entities/task/server-cache.test.ts'),
 'web':(WEB,'cd apps/web && bunx vitest run src/entities/task src/app/trpc.test.ts && bunx tsc --noEmit'),
 'bff':(BFF,'cd apps/bff && bun test src/platform/db/audit-retention.test.ts src/index.test.ts'),
 'owner':(OWNER,'bun test ./scripts/ci/terraform-app-secrets.test.ts'),
 'tf':(TF,'cd deploy/terraform && terraform test -no-color -filter=tests/alarms.tftest.hcl')}[sys.argv[1]]
M,cmd=suite; shard,of=int(sys.argv[2]),int(sys.argv[3])
for i,(n,f,a,b) in enumerate(M):
    if i%of!=shard: continue
    s=open(f).read()
    if n!='base':
        if a not in s: print('MISS',n); continue
        open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    open(f,'w').write(s)
    fails=re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,140})',o)+re.findall(r'(\S+\(\d+,\d+\): error .{0,100})',o)+re.findall(r'(Error: .{0,80})',o)
    summ=re.findall(r'(Tests .*|\d+ (?:pass|fail)$|Success!.*|Failure!.*)',o,re.M)
    print(f'[{n}] exit {r.returncode} {summ} {list(dict.fromkeys(fails))[:4]}',flush=True)
    if n=='base' and r.returncode: print(o[-6000:])
