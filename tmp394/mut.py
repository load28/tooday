import subprocess
H='apps/web/src/app/ssr-headers.ts';R='apps/web/src/router.tsx'
LINE="      if (!(await receivesSessionCookies())) return { user: null };\n"
CMP="hostnameOf(`http://${host}`) === hostnameOf(publicBffUrl())"
M=[
('고침을 뺌',R,LINE,""),
('서버면 늘 안 물음',R,LINE,"      if (typeof window === 'undefined') return { user: null };\n"),
('포트까지 견줌',H,"?.hostname","?.host"),
('출처를 견줌',H,"?.hostname","?.origin"),
('글자로 견줌',H,CMP,"publicBffUrl().includes(host.split(':')[0] ?? '')"),
('상위 도메인도 같다고 봄',H,CMP,"hostnameOf(publicBffUrl())?.endsWith(hostnameOf(`http://${host}`) ?? ' ') === true"),
('앞이 같으면 같다고 봄',H,CMP,"hostnameOf(`http://${host}`)?.startsWith(hostnameOf(publicBffUrl()) ?? ' ') === true"),
('뒤집음',H,"`) === hostnameOf","`) !== hostnameOf"),
('Host를 모르면 안 물음',H,"host === undefined || ","host !== undefined && "),
('내부 주소와 견줌',H,"publicBffUrl()","requestBffUrl()"),
('대소문자를 가림',H,CMP,"host.split(':')[0] === hostnameOf(publicBffUrl())"),
('브라우저도 안 물음',H,"Promise<boolean> => true)","Promise<boolean> => false)"),
]
for name,f,old,new in M:
    src=open(f).read()
    assert src.count(old)>=1,name
    out=src.replace(old,new)
    if 'requestBffUrl' in new: out=out.replace('import { publicBffUrl }','import { requestBffUrl }').replace('import { requestBffUrl() }','import { requestBffUrl }')
    open(f,'w').write(out)
    r=subprocess.run('cd apps/web && timeout 300 ../../node_modules/.bin/vitest run src/app src/router.test.ts src/entities/auth || timeout 1 false',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    t=r.stdout+r.stderr
    bad=sorted({l.strip()[-120:] for l in t.splitlines() if ' FAIL ' in l})
    print(f"M|변이|{'잡음' if r.returncode else '살아남음'}|{name}|{len(bad)}|{bad[:2]}",flush=True)
