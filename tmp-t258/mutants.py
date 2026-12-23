import re, subprocess, sys
D='deploy/terraform/data-stores.tf'; X='deploy/terraform/secrets.tf'
READ='ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string'; MADE='ephemeral.random_password.db_owner.result'
NUM='aws_secretsmanager_secret_version.db_owner.secret_string_wo_version'; VAR='var.db_owner_password_version'
M=[
 ('base',[]),
 ('앱의 비밀번호에 소유자가 만든 값',[(X,'ephemeral.random_password.app_db.result',MADE)]),
 ('Redis 토큰에 소유자가 만든 값',[(D,'ephemeral.random_password.redis.result',MADE)]),
]
shard,of=map(int,sys.argv[1:3])
for i,(name,edits) in enumerate(M):
    if i%of!=shard: continue
    keep={f:open(f).read() for f in (D,X)}
    for f,a,b in edits:
        s=open(f).read(); assert s.count(a)>=1,(name,a); open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(['bun','test','./scripts/ci/terraform-app-secrets.test.ts'],capture_output=True,text=True); o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    for f,s in keep.items(): open(f,'w').write(s)
    print(f'[{name}] exit {r.returncode}',re.findall(r'^\s*\d+ (?:pass|fail|error)s?$|Ran .*',o,re.M),flush=True)
    for l in re.findall(r'\(fail\) .*|terraform test가 .*|^Test assertion failed.*|^Error.*|^Redis 토큰과.*',o,re.M)[:8]: print('    ',l[:220])
    if name=='base' and r.returncode: print(o[-5000:])
