import subprocess, re, sys, os, shutil, time
from concurrent.futures import ThreadPoolExecutor
S='deploy/terraform/secrets.tf'; D='deploy/terraform/data-stores.tf'
RB='ephemeral.aws_secretsmanager_secret_version.redis_auth.secret_string'
M=[
 ('base',S,'',''),
 ('Redis에 만든 값을 바로 주기',D,'auth_token_wo              = '+RB,'auth_token_wo              = ephemeral.random_password.redis.result'),
 ('REDIS_URL에 만든 값을 바로 주기',S,RB,'ephemeral.random_password.redis.result'),
 ('Redis의 버전을 1로 고정',D,'aws_secretsmanager_secret_version.redis_auth.secret_string_wo_version','1'),
 ('비밀의 버전을 1로 고정',D,'secret_string_wo_version = var.redis_auth_token_version','secret_string_wo_version = 1'),
 ('앱의 비밀도 토큰 버전을 따르기',S,'secret_string_wo_version = 1','secret_string_wo_version = var.redis_auth_token_version'),
 ('JWT를 상태에 남기는 자원으로',S,[('ephemeral "random_password" "jwt"','resource "random_password" "jwt"'),('ephemeral.random_password.jwt','random_password.jwt')],None),
 ('앱 비밀번호를 상태에 남기는 자원으로',S,[('ephemeral "random_password" "app_db"','resource "random_password" "app_db"'),('ephemeral.random_password.app_db','random_password.app_db')],None),
 ('이메일 키에 JWT 키 쓰기',S,'BFF_EMAIL_HASH_SECRET = ephemeral.random_password.email_hash','BFF_EMAIL_HASH_SECRET = ephemeral.random_password.jwt'),
 ('JWT 키를 짧게',S,'length  = 64','length  = 16'),
 ('앱의 주소에 소유자 계정',S,'postgres://tooday_app_1:','postgres://tooday:'),
 ('앱의 주소에 소유자 비밀번호',S,'${ephemeral.random_password.app_db.result}','${random_password.db.result}'),
 ('sslmode 낮추기',S,'sslmode=verify-full','sslmode=require'),
 ('redis://로',S,'"rediss://','"redis://'),
 ('소유자의 비밀에 앱 계정',S,'postgres://${aws_db_instance.postgres.username}:','postgres://tooday_app_1:'),
 ('비밀에 키 하나 더',S,'    BFF_JWT_SECRET        =','    EXTRA = "x"\n    BFF_JWT_SECRET        ='),
]
M=[M[i] for i in (0,1,2,4)]
root=os.getcwd()
def one(i):
    n,f,a,b=M[i]; w=f'/tmp/m{i}'
    subprocess.run(f'mkdir -p {w} && cp -r scripts tsconfig.base.json package.json {w}/ && mkdir -p {w}/deploy && cp -r deploy/k8s {w}/deploy/ && rsync -a --exclude .terraform deploy/terraform {w}/deploy/ && ln -s {root}/deploy/terraform/.terraform {w}/deploy/terraform/.terraform',shell=True,check=True)
    if n!='base':
        p=f'{w}/{f}'; s=open(p).read()
        for x,y in (a if isinstance(a,list) else [(a,b)]):
            if x not in s: return f'MISS {n}'
            s=s.replace(x,y,1)
        open(p,'w').write(s)
    t=time.time(); r=subprocess.run('bun test ./scripts/ci/terraform-app-secrets.test.ts',shell=True,cwd=w,capture_output=True,text=True); o=r.stdout+r.stderr
    fails=[x[:70] for x in re.findall(r'\(fail\) .*? > (.*?) \[',o)]
    msg=re.findall(r'"summary":"([^"]{0,120})"',o)
    if n=='base' or not fails: open(f'/tmp/base{i}.txt','w').write(o[:9000])
    return f'{n}: exit {r.returncode} {time.time()-t:.0f}s {re.findall(r"(\d+) pass",o)} {re.findall(r"(\d+) fail",o)} {fails} {msg[:2] if r.returncode else ""}'
shard,of=int(sys.argv[1]),int(sys.argv[2])
with ThreadPoolExecutor(3) as e:
    for r in e.map(one,[i for i in range(len(M)) if i%of==shard]): print(r,flush=True)
os.system('cat /tmp/base*.txt 2>/dev/null | cut -c1-6000')
