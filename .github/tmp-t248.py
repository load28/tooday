import os, subprocess, sys
M='apps/bff/src/platform/db/migrations.ts'; R='apps/bff/src/platform/db/audit-retention.ts'; I='apps/bff/src/index.ts'
OWN="""    await sql`grant tooday_audit_retention to current_user with set true, inherit false`.execute(db);
    await sql`grant create on schema public to tooday_audit_retention`.execute(db);
    await sql`alter function prune_audit_events(integer) owner to tooday_audit_retention`.execute(db);
    await sql`revoke create on schema public from tooday_audit_retention`.execute(db);
    await sql`revoke tooday_audit_retention from current_user`.execute(db);
"""
line=lambda q: "    await sql`"+q+"`.execute(db);\n"
DROP13="    await sql`drop index concurrently if exists audit_events_occurred_at`.execute(db);\n    await sql`create index concurrently audit_events_occurred_at"
MUT={
 'baseline':None,
 'no-security-definer':(M,"language sql security definer","language sql"),
 'no-search-path':(M,"      set search_path = pg_catalog, pg_temp\n",""),
 'no-timezone':(M,"      set timezone = 'UTC'\n",""),
 '11-months':(M,"now() - interval '1 year'","now() - interval '11 months'"),
 '13-months':(M,"now() - interval '1 year'","now() - interval '13 months'"),
 '365-days':(M,"now() - interval '1 year'","now() - interval '365 days'"),
 'newer-instead':(M,"where occurred_at < now()","where occurred_at > now()"),
 'no-order':(M,"            order by occurred_at\n",""),
 'no-limit':(M,"            limit batch_size\n",""),
 'in-instead-of-any':(M,"id = any(array(","id in (("),
 'keep-public-execute':(M,line("revoke execute on function prune_audit_events(integer) from public"),""),
 'no-app-execute':(M,line("grant execute on function prune_audit_events(integer) to tooday_app"),""),
 'app-execute-grantable':(M,"prune_audit_events(integer) to tooday_app`","prune_audit_events(integer) to tooday_app with grant option`"),
 'owner-stays':(M,OWN,""),
 'keep-schema-create':(M,line("revoke create on schema public from tooday_audit_retention"),""),
 'keep-membership':(M,line("revoke tooday_audit_retention from current_user"),""),
 'no-set-grant':(M,line("grant tooday_audit_retention to current_user with set true, inherit false"),""),
 'no-schema-create':(M,line("grant create on schema public to tooday_audit_retention"),""),
 'update-too':(M,"grant select, delete on audit_events","grant select, delete, update on audit_events"),
 'users-too':(M,"grant select, delete on audit_events","grant select, delete on users, audit_events"),
 'login-role':(M,"create role tooday_audit_retention;","create role tooday_audit_retention login;"),
 'app-delete-grant':(M,"grant insert on audit_events to tooday_app","grant insert, delete on audit_events to tooday_app"),
 'no-index':(M,"  '0013_audit_events_occurred_at': migration0013AuditEventsOccurredAt,\n",""),
 'index-not-concurrent':(M,"create index concurrently audit_events_occurred_at","create index audit_events_occurred_at"),
 'index-no-drop-first':(M,DROP13,DROP13[DROP13.index('\n')+1:]),
 'index-in-transaction':(M,"const migration0013AuditEventsOccurredAt: AppMigration = {\n  outsideTransaction: true,\n","const migration0013AuditEventsOccurredAt: AppMigration = {\n"),
 'app-one-batch':(R,"      if (deleted < batchSize) break;\n","      break;\n"),
 'app-never-stops-early':(R,"      if (deleted < batchSize) break;\n",""),
 'app-stops-late':(R,"if (deleted < batchSize) break;","if (deleted === 0) break;"),
 'app-ignore-max':(R,"batch < maxBatches","batch < 100"),
 'app-batch-1000':(R,"BATCH_SIZE = 5_000","BATCH_SIZE = 1_000"),
 'app-max-10':(R,"MAX_BATCHES_PER_RUN = 100","MAX_BATCHES_PER_RUN = 10"),
 'app-weekly':(R,"24 * 60 * 60 * 1000","7 * 24 * 60 * 60 * 1000"),
 'app-no-log':(R,"if (deleted > 0) logger.info('audit_events_pruned', { deleted });","void deleted;"),
 'app-always-log':(R,"if (deleted > 0) logger","logger"),
 'app-failure-name':(R,"'audit_events_prune_failed'","'audit_prune_failed'"),
 'app-no-runjob':(R,"    runJob,\n    work","    work"),
 'index-not-started':(I,"const stopAuditRetention = startAuditRetention({ db, logger, runJob }).stop;","const stopAuditRetention = () => {}; void startAuditRetention;"),
 'index-no-lock':(I,"startAuditRetention({ db, logger, runJob })","startAuditRetention({ db, logger })"),
 'index-not-stopped':(I,"stopRefreshTokenSweep, stopAuditRetention]","stopRefreshTokenSweep]"),
}
env=dict(os.environ)
def psql(sql):
    return subprocess.run(['psql','-h','localhost','-U','postgres','-d','postgres','-qAt','-c',sql],env={**env,'PGPASSWORD':'postgres'},capture_output=True,text=True)
def clean():
    for d in psql("select datname from pg_database where datname like 'tooday%'").stdout.split(): psql(f'drop database "{d}" with (force)')
    for r in psql("select rolname from pg_roles where rolname like 'tooday%'").stdout.split():
        e=psql(f'drop role "{r}"').stderr
        if e: print('clean',e)
def fails(cmd,cwd,mark):
    r=subprocess.run(cmd,cwd=cwd,env=env,capture_output=True,text=True); out=r.stdout+r.stderr
    return r.returncode,sorted({l.split(' [')[0] for l in out.splitlines() if mark(l)}),out
part,parts=int(sys.argv[1]),int(sys.argv[2])
bad=False
for i,(name,change) in enumerate(MUT.items()):
    if i%parts!=part and name!='baseline': continue
    if change:
        path,a,b=change; o=open(path).read(); assert o.count(a)==1,(name,o.count(a)); open(path,'w').write(o.replace(a,b))
    clean()
    files=['src/platform/db/migrations.test.ts','src/platform/db/migrate.test.ts','src/platform/db/audit-retention.test.ts']
    if name=='baseline' or name.startswith('index-n') : files.append('src/index.test.ts')
    code,f,out=fails(['bun','test',*files],'apps/bff',lambda l:l.startswith('(fail)'))
    tcode,tf=(0,[])
    if path_ts:=(name=='baseline' or change[0]!=M):
        tcode,tf,tout=fails(['bunx','--no-install','tsc','--noEmit'],'apps/bff',lambda l:'error TS' in l)
    print(f'## {name}: {"SURVIVED" if code==0 and tcode==0 else "caught"} test exit {code}, fail {len(f)}, tsc exit {tcode}')
    for x in f[:8]+tf[:3]: print('   ',x[:180])
    if name=='baseline' and (code or tcode): print(out[-6000:]); print(tout[-2000:]); bad=True
    sys.stdout.flush()
    if change: open(path,'w').write(o)
sys.exit(1 if bad else 0)
