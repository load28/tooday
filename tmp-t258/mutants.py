import re, subprocess, sys
D='deploy/terraform/data-stores.tf'; X='deploy/terraform/secrets.tf'
READ='ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string'; MADE='ephemeral.random_password.db_owner.result'
NUM='aws_secretsmanager_secret_version.db_owner.secret_string_wo_version'; VAR='var.db_owner_password_version'
M=[
 ('base',[]),
 ('RDS에 만든 값을 바로',[(D,'password_wo         = '+READ,'password_wo         = '+MADE)]),
 ('bff-migrate에 만든 값을 바로',[(X,READ,MADE)]),
 ('RDS 번호 고정',[(D,'password_wo_version = '+NUM,'password_wo_version = 1')]),
 ('bff-migrate 번호 고정',[(X,'secret_string_wo_version = '+NUM,'secret_string_wo_version = 1')]),
 ('db-owner 번호 고정',[(D,VAR,'1')]),
 ('db-owner 번호 고정, 나머지는 변수를 바로',[(D,VAR,'1'),(D,NUM,VAR),(X,NUM,VAR)]),
 ('읽을 버전 안 정하기',[(D,'  version_id = aws_secretsmanager_secret_version.db_owner.version_id\n','')]),
 ('소유자 번호가 Redis 번호를 따르기',[(D,VAR,'var.redis_auth_token_version')]),
 ('bff-migrate 번호가 Redis 번호를 따르기',[(X,'secret_string_wo_version = '+NUM,'secret_string_wo_version = var.redis_auth_token_version')]),
 ('만든 값을 resource로',[(D,'ephemeral "random_password" "db_owner"','resource "random_password" "db_owner"'),(D,MADE,'random_password.db_owner.result')]),
 ('resource로 만들어 password로 바로',[(D,'ephemeral "random_password" "db_owner"','resource "random_password" "db_owner"'),(D,MADE,'random_password.db_owner.result'),(D,'password_wo         = '+READ+'\n','password = random_password.db_owner.result\n'),(D,'  password_wo_version = '+NUM+'\n','')]),
 ('resource로 만들어 bff-migrate에 secret_string으로',[(D,'ephemeral "random_password" "db_owner"','resource "random_password" "db_owner"'),(D,MADE,'random_password.db_owner.result'),(X,READ,'random_password.db_owner.result'),(X,'  secret_string_wo = jsonencode({\n    DATABASE_URL = "postgres://${aws_db','  secret_string = jsonencode({\n    DATABASE_URL = "postgres://${aws_db'),(X,'  secret_string_wo_version = '+NUM+'\n','')]),
 ('앱의 비밀번호에 소유자 것',[(X,'ephemeral.random_password.app_db.result',READ)]),
 ('소유자 비밀번호 16자',[(D,'"db_owner" {\n  length  = 32','"db_owner" {\n  length  = 16')]),
 ('소유자 주소에 앱 계정',[(X,'postgres://${aws_db_instance.postgres.username}:','postgres://tooday_app_1:')]),
 ('소유자 번호가 bff까지 다시 쓰기',[(X,'secret_string_wo_version = 1','secret_string_wo_version = '+NUM)]),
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
