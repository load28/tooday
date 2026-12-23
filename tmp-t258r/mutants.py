import re, subprocess, sys
D='deploy/terraform/data-stores.tf'; X='deploy/terraform/secrets.tf'
READ='ephemeral.aws_secretsmanager_secret_version.db_owner.secret_string'
M={
 'guard-base':[],
 'rds-gets-redis-token':[(D,'password_wo         = '+READ,'password_wo         = ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string')],
 'migrate-gets-redis-token':[(X,READ,'ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string')],
 'rds-ignores-number':[(D,'  performance_insights_enabled = true\n','  performance_insights_enabled = true\n  lifecycle {\n    ignore_changes = [password_wo_version]\n  }\n')],
 'migrate-ignores-number':[(X,'secret_string_wo_version = aws_secretsmanager_secret_version.db_owner.secret_string_wo_version\n','secret_string_wo_version = aws_secretsmanager_secret_version.db_owner.secret_string_wo_version\n  lifecycle {\n    ignore_changes = [secret_string_wo_version]\n  }\n')],
 'app-reuses-owner-value':[(X,'ephemeral "random_password" "app_db"','ephemeral "random_password" "app_db_unused"'),(X,'ephemeral.random_password.app_db.result','ephemeral.random_password.db_owner.result')],
 'derived-value-in-state':[(D,'resource "aws_db_parameter_group" "postgres"','resource "random_password" "db_owner_copy" {\n  length  = 32\n  special = false\n}\n\nresource "aws_db_parameter_group" "postgres"'),(D,'ephemeral.random_password.db_owner.result','strrev(random_password.db_owner_copy.result)')],
}
name=sys.argv[1]
if name=='guard-base': exec(open('tmp-t258r/guard.py').read())
for f,a,b in M[name]:
    s=open(f).read(); assert s.count(a)>=1,(name,a); open(f,'w').write(s.replace(a,b,1))
r=subprocess.run(['bun','test','./scripts/ci/terraform-app-secrets.test.ts'],capture_output=True,text=True); o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
print(f'[{name}] exit {r.returncode}'); print(o[-2500:])
