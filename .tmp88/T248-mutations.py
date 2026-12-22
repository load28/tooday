import os, subprocess, sys
M='apps/bff/src/platform/db/migrations.ts'; R='apps/bff/src/platform/db/audit-retention.ts'
OWN="""    await sql`grant tooday_audit_retention to current_user with set true, inherit false`.execute(db);
    await sql`grant create on schema public to tooday_audit_retention`.execute(db);
    await sql`alter function prune_audit_events(integer) owner to tooday_audit_retention`.execute(db);
    await sql`revoke create on schema public from tooday_audit_retention`.execute(db);
    await sql`revoke tooday_audit_retention from current_user`.execute(db);
"""
def cut(line): return (line, '')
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
 'keep-public-execute':(M,"    await sql`revoke execute on function prune_audit_events(integer) from public`.execute(db);\n",""),
 'no-app-execute':(M,"    await sql`grant execute on function prune_audit_events(integer) to tooday_app`.execute(db);\n",""),
 'owner-stays':(M,OWN,""),
 'keep-schema-create':(M,"    await sql`revoke create on schema public from tooday_audit_retention`.execute(db);\n",""),
 'keep-membership':(M,"    await sql`revoke tooday_audit_retention from current_user`.execute(db);\n",""),
 'no-set-grant':(M,"    await sql`grant tooday_audit_retention to current_user with set true, inherit false`.execute(db);\n",""),
 'no-schema-create':(M,"    await sql`grant create on schema public to tooday_audit_retention`.execute(db);\n",""),
 'update-too':(M,"grant select, delete on audit_events","grant select, delete, update on audit_events"),
 'login-role':(M,"create role tooday_audit_retention;","create role tooday_audit_retention login;"),
 'index-not-concurrent':(M,"create index concurrently audit_events_occurred_at","create index audit_events_occurred_at"),
 'app-delete-grant':(M,"grant insert on audit_events to tooday_app","grant insert, delete on audit_events to tooday_app"),
 'app-one-batch':(R,"      if (removed < batchSize) break;\n","      break;\n"),
 'app-never-stops-early':(R,"      if (removed < batchSize) break;\n",""),
 'app-ignore-max':(R,"batch < maxBatches","batch < 100"),
 'app-no-log':(R,"if (deleted > 0) logger.info('audit_events_pruned', { deleted });","void deleted;"),
 'app-always-log':(R,"if (deleted > 0) logger","logger"),
}
env=dict(os.environ)
def psql(sql, db='postgres'):
    return subprocess.run(['psql','-h','localhost','-U','postgres','-d',db,'-qAt','-c',sql],env={**env,'PGPASSWORD':'postgres'},capture_output=True,text=True)
def clean():
    for d in psql("select datname from pg_database where datname like 'tooday%'").stdout.split(): psql(f'drop database "{d}" with (force)')
    for r in psql("select rolname from pg_roles where rolname like 'tooday%'").stdout.split(): 
        e=psql(f'drop role "{r}"').stderr
        if e: print('clean',e)
KEEP={'baseline','365-days','in-instead-of-any','no-search-path','no-timezone','no-security-definer','keep-public-execute','owner-stays','no-index'}
MUT['no-index']=(M,"  '0013_audit_events_occurred_at': migration0013AuditEventsOccurredAt,\n",'')
MUT={k:v for k,v in MUT.items() if k in KEEP}
part,parts=int(sys.argv[1]),int(sys.argv[2])
for i,(name,change) in enumerate(MUT.items()):
    if i%parts!=part: continue
    if change:
        path,a,b=change; o=open(path).read(); assert o.count(a)==1,(name,o.count(a)); open(path,'w').write(o.replace(a,b))
    if name=='in-instead-of-any': pass
    clean()
    r=subprocess.run(['bun','test','src/platform/db/migrations.test.ts','src/platform/db/migrate.test.ts','src/platform/db/audit-retention.test.ts'],cwd='apps/bff',env=env,capture_output=True,text=True)
    out=r.stdout+r.stderr
    fails=sorted({l.split(' [')[0] for l in out.splitlines() if l.startswith('(fail)')})
    print(f'## {name}: exit {r.returncode}, fail {len(fails)}'); [print('   ',f[:170]) for f in fails[:6]]
    if name=='baseline' and r.returncode: print(out[-6000:])
    sys.stdout.flush()
    if change: open(path,'w').write(o)
