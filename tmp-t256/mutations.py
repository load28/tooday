import subprocess, re, sys, os, time
from concurrent.futures import ThreadPoolExecutor
S='deploy/terraform/secrets.tf'; D='deploy/terraform/data-stores.tf'; F='scripts/fake-aws.ts'; T='deploy/terraform/tests/with-fake-aws/app_secrets.tftest.hcl'; C='scripts/ci/terraform-app-secrets.test.ts'
RB='ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string'
def res(n): return [(f'ephemeral "random_password" "{n}"',f'resource "random_password" "{n}"'),(f'ephemeral.random_password.{n}.result',f'random_password.{n}.result')]
M=[
 ('base',S,[]),
 ('Redis에 만든 값을 바로 주기',D,[('auth_token_wo              = '+RB,'auth_token_wo              = ephemeral.random_password.redis.result')]),
 ('REDIS_URL에 만든 값을 바로 주기',S,[(RB,'ephemeral.random_password.redis.result')]),
 ('다시 읽을 때 version_id 빼기',D,[('  version_id = aws_secretsmanager_secret_version.redis_auth.version_id\n','')]),
 ('Redis의 번호를 1로 고정',D,[('aws_secretsmanager_secret_version.redis_auth.secret_string_wo_version','1')]),
 ('redis-auth의 번호를 1로 고정',D,[('secret_string_wo_version = var.redis_auth_token_version','secret_string_wo_version = 1')]),
 ('redis-auth의 번호를 1로 고정, Redis는 변수를 바로 따르기',D,[('secret_string_wo_version = var.redis_auth_token_version','secret_string_wo_version = 1'),('aws_secretsmanager_secret_version.redis_auth.secret_string_wo_version','var.redis_auth_token_version')]),
 ('bff의 번호도 토큰 번호를 따르기',S,[('secret_string_wo_version = 1','secret_string_wo_version = var.redis_auth_token_version')]),
 ('JWT를 상태에 남는 자원으로',S,res('jwt')),
 ('이메일 키를 상태에 남는 자원으로',S,res('email_hash')),
 ('앱 비밀번호를 상태에 남는 자원으로',S,res('app_db')),
 ('Redis 토큰을 상태에 남는 자원으로',D,res('redis')),
 ('이메일 키에 JWT 키 쓰기',S,[('BFF_EMAIL_HASH_SECRET = ephemeral.random_password.email_hash','BFF_EMAIL_HASH_SECRET = ephemeral.random_password.jwt')]),
 ('JWT 키를 16자로',S,[('length  = 64','length  = 16')]),
 ('Redis 토큰을 16자로',D,[('ephemeral "random_password" "redis" {\n  length  = 32','ephemeral "random_password" "redis" {\n  length  = 16')]),
 ('앱의 주소에 소유자 계정',S,[('postgres://tooday_app_1:','postgres://tooday:')]),
 ('앱의 주소에 소유자 비밀번호',S,[('${ephemeral.random_password.app_db.result}','${random_password.db.result}')]),
 ('sslmode 낮추기',S,[('sslmode=verify-full','sslmode=require')]),
 ('redis://로',S,[('"rediss://','"redis://')]),
 ('소유자의 비밀에 앱 계정',S,[('postgres://${aws_db_instance.postgres.username}:','postgres://tooday_app_1:')]),
 ('bff에 키 하나 더',S,[('    BFF_JWT_SECRET        =','    EXTRA = "x"\n    BFF_JWT_SECRET        =')]),
 ('bff의 이름 바꾸기',S,[('tooday/${var.environment}/bff"','tooday/${var.environment}/bff-app"')]),
 ('Redis를 토큰 없이',D,[('  auth_token_wo              = '+RB+'\n',''),('  auth_token_wo_version      = aws_secretsmanager_secret_version.redis_auth.secret_string_wo_version\n','')]),
 ('회전 SET',D,[('  auth_token_wo_version ','  auth_token_update_strategy = "SET"\n  auth_token_wo_version ')]),
 ('확인: 회전 ROTATE를 적기',D,[('  auth_token_wo_version ','  auth_token_update_strategy = "ROTATE"\n  auth_token_wo_version ')]),
 ('확인: 토큰 번호 1.5',T,[('redis_auth_token_version = 2','redis_auth_token_version = 1.5')]),
 ('확인: 토큰 번호 null',T,[('redis_auth_token_version = 2','redis_auth_token_version = null')]),
 ('확인: 토큰 번호 0',T,[('redis_auth_token_version = 2','redis_auth_token_version = 0')]),
 ('확인: 가짜 서버가 모르는 Secrets Manager API',F,[("    case 'GetResourcePolicy':\n",'')]),
 ('확인: 가짜 서버가 모르는 ElastiCache API',F,[("    case 'ModifyReplicationGroup':\n",'')]),
 ('확인: ListTagsForResource가 500',F,[("      return succeeded(xml('TagList', ''));","      return answer('', 500);")]),
 ('확인: 가짜 서버가 모르는 DescribeCacheClusters',F,[("    case 'DescribeCacheClusters':\n","    case 'X':\n")]),
 ('확인: 끝나지 않는 Redis(제한 60초)',F,[("Status: 'available',","Status: 'creating',")]),
]
keep=['base','회전','Redis의 번호','REDIS_URL에 만든','Redis를 토큰']
M=[m for m in M if any(k in m[0] for k in keep)]
root=os.getcwd()
def one(i):
    n,f,rs=M[i]; w=f'/tmp/m{i}'
    subprocess.run(f'mkdir -p {w}/deploy && cp -r scripts tsconfig.base.json package.json {w}/ && cp -r deploy/k8s {w}/deploy/ && rsync -a --exclude .terraform deploy/terraform {w}/deploy/ && ln -s {root}/deploy/terraform/.terraform {w}/deploy/terraform/.terraform',shell=True,check=True)
    p=f'{w}/{f}'; s=open(p).read()
    for x,y in rs:
        if x not in s: return f'MISS {n}: {x}'
        s=s.replace(x,y,1)
    open(p,'w').write(s)
    if '제한 60초' in n:
        q=f'{w}/{C}'; c=open(q).read(); assert '240_000' in c; open(q,'w').write(c.replace('240_000','60_000'))
    t=time.time(); r=subprocess.run('bun test ./scripts/ci/terraform-app-secrets.test.ts',shell=True,cwd=w,capture_output=True,text=True); o=r.stdout+r.stderr
    fails=[x[:70] for x in re.findall(r'\(fail\) .*? > (.*?)(?: \[|\n)',o)]
    out=f'### {n}: exit {r.returncode} {time.time()-t:.0f}s pass {re.findall(r"(\d+) pass",o)} fail {re.findall(r"(\d+) fail",o)} {fails}'
    if r.returncode and not fails:
        k=o.find('error: '); out+='\n'+o[k:k+1500]
    if n=='base': out+='\n'+o[:3000]
    return out
shard,of=int(sys.argv[1]),int(sys.argv[2])
with ThreadPoolExecutor(3) as e:
    for r in e.map(one,[i for i in range(len(M)) if i%of==shard]): print(r,flush=True)
