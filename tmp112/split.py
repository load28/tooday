# app.test.ts를 나누는 시안. 저장소 루트에서 돌린다.
import re,sys
D='apps/bff/src/';src=open(D+'app.test.ts').read().split('\n')
L=lambda a,b:src[a-1:b]
ded=lambda ls,n=2:[l[n:] if l.startswith(' '*n) else l for l in ls]
def at(text,start=1):
    for i in range(start,len(src)+1):
        if src[i-1].startswith(text): return i
    raise SystemExit('없음 '+text)
def end(start):
    ind=re.match(' *',src[start-1]).group()
    for i in range(start+1,len(src)+1):
        if re.match(ind+r'\}\);?$|'+ind+r'\}$',src[i-1]): return i
def block(text,start=1,d=0):
    a=at(text,start);return ded(L(a,end(a)),d) if d else L(a,end(a))
imp_end=at("function setup(")-1
imports='\n'.join(L(1,imp_end-1)).strip()
# 가져오기 표: 이름 → (모듈, type 여부)
table={}
for m in re.finditer(r"import (type )?\{([^}]*)\} from '([^']+)';|import \* as v from 'valibot';",imports):
    if not m.group(3): table['v']=('valibot',None);continue
    for n in m.group(2).split(','):
        n=n.strip()
        if not n: continue
        t=bool(m.group(1)) or n.startswith('type ');n=n.replace('type ','');table[n]=(m.group(3),t)
order=list(dict.fromkeys(m for m,_ in table.values()))
def build(body,local):
    text='\n'.join(body);strip=re.sub(r"//.*|/\*.*?\*/",'',text)
    strip=re.sub(r"'(?:[^'\\\n]|\\.)*'","''",strip)
    out={}
    for n,(mod,t) in {**table,**local}.items():
        if re.search(r'(?:(?<![\w.$])|(?<=\.\.\.))'+re.escape(n)+r'(?![\w$])',strip) and not re.search(r'(function|const) '+re.escape(n)+r'\b',strip): out.setdefault(mod,[]).append((n,t))
    lines=[]
    key=lambda m:(0 if m=='bun:test' else 1 if not m.startswith('#') else 2,m)
    for mod in sorted(out,key=key):
        names=out[mod]
        if mod=='valibot': lines.append("import * as v from 'valibot';");continue
        names.sort(key=lambda x:(x[0].lower(),))
        if all(t for _,t in names): s='import type { '+', '.join(n for n,_ in names)+" } from '"+mod+"';"
        else: s='import { '+', '.join(('type ' if t else '')+n for n,t in names)+" } from '"+mod+"';"
        if len(s)>130: s=s.replace('{ ','{\n  ',1).replace(', ',',\n  ').replace(' }',',\n}',1)
        lines.append(s)
    return '\n'.join(lines)+'\n\n'+text.strip('\n')+'\n'
def export(ls): return [l if 'trpcSuccessEnvelopeSchema =' in l else re.sub(r'^(async function|function|const|type)',r'export \1',l) for l in ls]
A='#bff/app.fixture';T='#bff/task.fixture'
af=['setup','setupSql','SIGNUP_BODY','trpcPath','NATIVE_CLIENT_HEADERS','nativeAuthResponseSchema','nativeRefreshResponseSchema','createProjectResponseSchema','postJson','accessCookieHeader','refreshCookieHeader','unwrapTrpcData','signup','bearer']
tf=['RANGE','TASK_INPUT','authHeader','rangePath','fetchRange','createProject','createTask','signupOther','updateTask']
LA={**{n:(A,False) for n in af},'TestApp':(A,True)};LT={**LA,**{n:(T,False) for n in tf}}
bearer=['',*export(ded([src[at('  const bearer')-1]]))]
files={}
files['app.fixture.ts']=(export(L(at('function setup('),at("describe('health'")-1))+bearer,{})
tk=at("describe('task — ")
helpers=L(tk+1,at("  it('인증 없이는",tk)-1)
files['task.fixture.ts']=(export(ded(helpers))+['']+export(block('  async function updateTask',tk,2)),{n:v for n,v in LA.items()})
J=lambda *bs:[x for b in bs for x in (*b,'')]
files['app.test.ts']=(J(*[block(f"describe('{t}") for t in ('health','ready (T056)','처리되지','HTTP 캐시')]),LA)
files['auth-signup.test.ts']=(J(block("describe('auth.signup',"),block("describe('auth.signup — ")),LA)
lo=at("describe('auth.logout',");reuse=at("  it('재사용 탐지가",lo)
files['auth-session.test.ts']=(J(block("describe('auth.login'"),block("describe('auth.getCurrentUser"),L(lo,reuse-2)+['});']),LA)
rf=block("describe('auth.refresh',")
files['auth-refresh.test.ts']=(rf[:-1]+['']+L(reuse,end(reuse))+['});'],LA)
ac=at("describe('계정 보호");B=lambda t,s=ac:block('  describe'+t,s,2)
files['account-protection.test.ts']=(ded(L(at('  async function login',ac),at("  describe('auth.changePassword'",ac)-1))+J(B("('auth.changePassword'"),B("('auth.logoutAll'"),B("('auth.deleteAccount'"),B("('sessions_valid_after"),B(".skipIf(")),LA)
files['account-audit.test.ts']=(J(B("('보안 이벤트"),B("('감사 기록")),LA)
q=at("  describe('사용자별 쿼터",tk);cap=at("  describe('입력 상한",tk);st=at('  const STORES',tk);dl=at("  describe('델타 동기화",tk)
um=at('  async function updateTask',tk)
files['task.test.ts']=([src[tk-1]]+L(at("  it('인증 없이는",tk),um-1)+L(end(um)+2,cap-1)+L(end(q)+2,dl-1)+L(q,end(q))+['});'],LT)
files['request-input.test.ts']=(J(block("  describe('입력 상한",tk,2),ded(L(st,at("  describe.each(STORES)('요청에",tk)-2)),block("  describe.each(STORES)('요청에",tk,2),block("  describe.each(STORES)('저장하거나",tk,2)),LT)
files['task-sync.test.ts']=(block("  describe('델타",tk,2),LT)
files['task-insights.test.ts']=(block("  describe('task.insights",tk,2),LT)
for f,(b,loc) in files.items(): open(D+f,'w').write(build(b,loc))
