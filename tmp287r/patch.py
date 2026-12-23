import re,sys
B='apps/bff/src/'
def sub(p,a,b):
    s=open(p).read(); assert s.count(a)==1,(p,a,s.count(a)); open(p,'w').write(s.replace(a,b))
sub(B+'app.ts','export function createApp(deps: AppDeps) {\n','export function createApp(deps: AppDeps) {\n  record(deps);\n')
s=open(B+'app.ts').read(); open(B+'app.ts','w').write("import { record } from '#bff/fp';\n"+s)
p=B+'modules/auth/access-token.ts'
sub(p,'export function createAccessTokenService({','function createInner({')
open(p,'a').write("\nexport function createAccessTokenService(o: Parameters<typeof createInner>[0]): AccessTokenService {\n  return Object.assign(createInner(o), { opts: { ...o } });\n}\n")
open(B+'fp.ts','w').write(open('tmp287r/fp.ts').read())
if 'old' in sys.argv: # 옛 setupSql은 설정만 얻으려고 앱을 하나 더 만든다. 호출 수를 맞춘다
    sub(B+'app.test.ts','const { config } = setup(overrides);','const config = testConfig(overrides);')
