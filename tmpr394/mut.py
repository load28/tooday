import subprocess, re, pathlib, json
web = pathlib.Path('apps/web')
H = web/'src/app/ssr-headers.ts'; R = web/'src/router.tsx'
h0, r0 = H.read_text(), R.read_text()
RET = "return host === undefined || hostnameOf(`http://${host}`) === hostnameOf(publicBffUrl());"
CALL = "if (!(await receivesSessionCookies())) return { user: null };"
def h(a, b): return lambda: H.write_text(h0.replace(a, b, 1)) if a in h0 else 1/0
def r(a, b): return lambda: R.write_text(r0.replace(a, b, 1)) if a in r0 else 1/0
M = [
 ('바꾸지 않음', lambda: None),
 ('고침을 뺌(router)', r(CALL, "")),
 ('X-Forwarded-Host를 봄', h("getRequestHeader('host')", "getRequestHeader('x-forwarded-host')")),
 ('Host 없음 분기를 뺌', h("host === undefined || ", "")),
 ('Host 없음이면 안 물음', h("host === undefined || ", "host !== undefined && ")),
 ('host로 견줌(포트 포함)', h("?.hostname;", "?.host;")),
 ('뒤집음', h(") === hostnameOf(", ") !== hostnameOf(")),
 ('상위 도메인도 같다고 봄', h(RET, "return host === undefined || (hostnameOf(publicBffUrl()) ?? '').endsWith(hostnameOf(`http://${host}`) ?? '');")),
 ('하위 도메인도 같다고 봄', h(RET, "return host === undefined || (hostnameOf(`http://${host}`) ?? '').endsWith((hostnameOf(publicBffUrl()) ?? '').split('.').slice(1).join('.') || 'localhost');")),
 ('브라우저는 안 물음', h("Promise<boolean> => true", "Promise<boolean> => false")),
 ('쿠키 헤더가 없을 때만 안 물음', h(RET, "return getRequestHeader('cookie') !== undefined || host === undefined;")),
 ('묻지 않고 던짐', r(CALL, "if (!(await receivesSessionCookies())) throw new Error('unknown');")),
 ('건너뛰지만 undefined 반환(타입)', r(CALL, "if (!(await receivesSessionCookies())) return { user: undefined };")),
 ('import를 빠뜨림', h("import { publicBffUrl } from '@/app/runtime-config';\n", "")),
]
for name, apply in M:
    H.write_text(h0); R.write_text(r0); apply()
    t = subprocess.run(['bun','run','typecheck'], cwd=web, capture_output=True, text=True)
    u = subprocess.run(['bun','run','test','src/app/ssr-headers.test.ts'], cwd=web, capture_output=True, text=True)
    out = re.sub(r'\x1b\[[0-9;]*m','',u.stdout+u.stderr)
    f = re.search(r'Tests\s+(.*)', out)
    ref = 'ReferenceError' in out
    print('R|변이|'+name+'|타입 '+('통과' if t.returncode==0 else '실패')+'|단위 '+('통과' if u.returncode==0 else '실패')+'|'+(f.group(1) if f else '')+('|ReferenceError' if ref else ''), flush=True)
H.write_text(h0); R.write_text(r0)
