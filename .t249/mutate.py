import re,sys
D='apps/bff/src/platform/db/'
def sub(p,a,b):
    s=open(D+p).read(); assert s.count(a)==1,(p,a,s.count(a)); open(D+p,'w').write(s.replace(a,b))
M='migrations.ts'
END="    await sql`grant select on kysely_migration to tooday_app`.execute(db);\n"
add=lambda q: lambda: sub(M,END,END+"    await sql`%s`.execute(db);\n"%q)
role=lambda a: lambda: sub(M,"create role tooday_app;","create role tooday_app %s;"%a)
AUD="grant insert on audit_events to tooday_app"
NEW="const MIGRATIONS: Record<string, AppMigration> = {\n"
def newtable(typed):
    sub(M,"  '0012_app_role': migration0012AppRole,\n","  '0012_app_role': migration0012AppRole,\n  '0013_extra': { async up(db) { await sql`create table extra (id int not null)`.execute(db); } },\n")
    if typed: sub('schema.ts',"export interface DatabaseSchema {\n","export interface DatabaseSchema {\n  extra: { id: number };\n")
X={
'00-none':lambda:None,
'24a-audit-select':lambda:sub(M,AUD,"grant insert, select on audit_events to tooday_app"),
'24b-audit-update':lambda:sub(M,AUD,"grant insert, update on audit_events to tooday_app"),
'24c-audit-delete':lambda:sub(M,AUD,"grant insert, delete on audit_events to tooday_app"),
'25a-audit-all':lambda:sub(M,AUD,"grant all on audit_events to tooday_app"),
'25b-all-tables':add("grant select, insert, update, delete on all tables in schema public to tooday_app"),
'26-default-privileges':add("alter default privileges in schema public grant select on tables to tooday_app"),
'27-column':add("grant select (event) on audit_events to tooday_app"),
'28a-public-table':add("grant select on audit_events to public"),
'28b-public-column':add("grant select (event) on audit_events to public"),
'29a-login':role('login'),'29b-createrole':role('createrole'),'29c-createdb':role('createdb'),
'29d-replication':role('replication'),'29e-bypassrls':role('bypassrls'),
'30a-new-table':lambda:newtable(False),'30b-new-table-typed':lambda:newtable(True),
'31a-no-exception':lambda:sub(M,"      exception when duplicate_object or unique_violation then null;\n",""),
'31b-duplicate-object-only':lambda:sub(M,"duplicate_object or unique_violation","duplicate_object"),
'31c-unique-violation-only':lambda:sub(M,"duplicate_object or unique_violation","unique_violation"),
'32-test-as-owner':lambda:sub('testing.ts',"  return app;\n","  return owner;\n"),
'33a-superuser':role('superuser'),
'33b-superuser-statement':add("alter table tasks disable trigger all"),
'34-grant-option':lambda:sub(M,AUD,AUD+" with grant option"),
'35-schema-create':lambda:sub(M,"grant usage on schema","grant usage, create on schema"),
'36-owner':add("alter table audit_events owner to tooday_app"),
'37-function':add("create function extra() returns int language sql as 'select 1'"),
'38-member-of':add("grant pg_read_all_data to tooday_app"),
'39-view':add("create view extra as select id from users"),
}
X.update({
'40a-db-create-public':add("do $x$ begin execute format('grant create on database %I to public', current_database()); end $x$"),
'40b-db-create-role':add("do $x$ begin execute format('grant create on database %I to tooday_app', current_database()); end $x$"),
'41-other-schema':add("create schema other"),
'42a-other-schema-table':lambda:(add("create schema other")(),add("create table other.t (id int)")(),add("grant usage on schema other to public")(),add("grant select on other.t to public")()),
'42b-other-schema-definer':lambda:(add("create schema other")(),add("grant usage on schema other to public")(),add("create function other.f() returns void language sql security definer as 'delete from public.audit_events'")()),
'43-other-schema-create':lambda:(add("create schema other")(),add("grant create on schema other to public")()),
'44-schema-grant-option':lambda:sub(M,"grant usage on schema public to tooday_app","grant usage on schema public to tooday_app with grant option"),
'45-public-schema-create-public':add("grant create on schema public to public"),
'46-db-temp-revoked':add("do $x$ begin execute format('revoke temporary on database %I from public', current_database()); end $x$"),
})
LINES={'users':['select','insert','update','delete'],'projects':['select','insert','update','delete'],'tasks':['select','insert','update','delete'],
'refresh_tokens':['select','insert','update','delete','truncate'],'sync_counters':['select','insert','update'],'audit_events':['insert'],'kysely_migration':['select']}
def revoke(t,p): return add("revoke %s on %s from tooday_app"%(p,t))
for t,ps in LINES.items():
    for p in ps: X['01-minus-%s-%s'%(t,p)]=revoke(t,p)
X['01-minus-schema-usage']=lambda:sub(M,"    await sql`grant usage on schema public to tooday_app`.execute(db);\n","")
if len(sys.argv)<2: print('\n'.join(k for k in sorted(X) if k[:2] in ('00','24','29','32','35','40','41','42','43','44','45','46')))
else: X[sys.argv[1]]()
