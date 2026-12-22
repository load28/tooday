import pathlib,subprocess
R=pathlib.Path('deploy/terraform/data-stores.tf'); F=pathlib.Path('scripts/fake-aws.ts')
M=[('기준',R,'',''),
('auth_token_update_strategy = "SET"',R,'  auth_token_wo_version      = aws','  auth_token_update_strategy = "SET"\n  auth_token_wo_version      = aws'),
('ModifyReplicationGroup이 실패',F,"    case 'ModifyReplicationGroup':\n","    case 'ModifyReplicationGroup':\n      if (token !== null) return answer(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'InvalidReplicationGroupState', Message: 'x' }))), 400);\n")]
for n,p,a,b in M:
    o=p.read_text(); assert not a or o.count(a)>=1,n
    p.write_text(o.replace(a,b,1) if a else o)
    r=subprocess.run(['bun','test','./scripts/ci/terraform-app-secrets.test.ts'],capture_output=True,text=True)
    p.write_text(o)
    print('###',n,'종료 코드',r.returncode); print('\n'.join(l for l in r.stderr.splitlines() if 'pass' in l or 'fail' in l or 'rror' in l)[:1500],flush=True)
