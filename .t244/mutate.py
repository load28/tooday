import subprocess, sys
W='apps/web/';B='apps/bff/'
S='scripts/ci/check-production-images.ts'
def sub(path, old, new, count=1):
    s=open(path).read(); assert old in s,(path,old); open(path,'w').write(s.replace(old,new,count))
def mv(a,b): subprocess.run(['git','mv',a,b],check=True)
def dev(dep):
    import re
    s=open(B+'package.json').read(); line=re.search(r'    "%s": "[^"]+",?\n'%dep,s).group(0)
    s=s.replace(line,'',1).replace('"devDependencies": {\n','"devDependencies": {\n'+line.rstrip('\n').rstrip(',')+',\n',1)
    s=re.sub(r',(\n  \},)',r'\1',s); open(B+'package.json','w').write(s)
    s=open('bun.lock').read(); i=s.index('"apps/bff": {'); j=s.index('"apps/design-guide": {'); b=s[i:j]
    line=re.search(r'        "%s": "[^"]+",\n'%dep,b).group(0)
    b=b.replace(line,'',1).replace('"devDependencies": {\n','"devDependencies": {\n'+line,1); open('bun.lock','w').write(s[:i]+b+s[j:])
def always500(): sub(W+'src/routes/_public/route.tsx','    const user = await',"    if (typeof window === 'undefined') throw new Error('always');\n    const user = await")
def drop_stage(start,end):
    s=open(S).read(); i=s.index(start); j=s.index(end,i); open(S,'w').write(s[:i]+s[j:])
NORMAL="  { name: 'BFF가 켜져 있을 때"
M={
'01-start-ts': lambda: mv(W+'src/start.ts',W+'src/start-entry.ts'),
'02-server-ts': lambda: mv(W+'src/server.ts',W+'src/server-entry.ts'),
'03-no-middleware': lambda: sub(W+'src/start.ts','requestMiddleware: [securityHeadersMiddleware]','requestMiddleware: []'),
'04-no-failure-log': lambda: sub(W+'src/server.ts','  logRouteFailure(context.router.state.matches);\n',''),
'05-no-ssr-nonce': lambda: sub(W+'src/router.tsx','ssr: { nonce: getCspNonce() }','ssr: {}'),
'06-no-route-rules': lambda: sub(W+'vite.config.ts',"nitro({ routeRules: { '/**': { headers: securityHeaders } } })",'nitro({})'),
'07-no-nitro-preset': lambda: sub(W+'Dockerfile','ENV NITRO_PRESET=node-server\n',''),
'08-public-url-ignored': lambda: sub(W+'src/app/runtime-config.ts','process.env.BFF_PUBLIC_URL || ',''),
'09-no-shared-node-modules': lambda: sub(B+'Dockerfile','COPY --from=install /app/packages/shared/node_modules ./packages/shared/node_modules\n',''),
'10a-valibot-dev': lambda: dev('valibot'),
'10b-kysely-dev': lambda: dev('kysely'),
'11a-shell-cmd': lambda: sub(B+'Dockerfile','CMD ["bun", "src/index.ts"]','CMD bun src/index.ts'),
'11b-shell-stays': lambda: sub(B+'Dockerfile','CMD ["bun", "src/index.ts"]','CMD bun src/index.ts; true'),
'11c-no-sigterm': lambda: sub(B+'src/index.ts',"process.on('SIGTERM', () => void shutdown('SIGTERM'));\n",''),
'12-no-migrate-stage': lambda: drop_stage("  {\n    name: 'BFF 이미지로 마이그레이션을","  {\n    name: `BFF를 켜고"),
'13-no-postgres': lambda: open('.t244/stop-postgres','w').write('1'),
'14-web-writes-app': lambda: sub(W+'Dockerfile','CMD ["node", ".output/server/index.mjs"]','CMD ["sh", "-c", "touch /app/x && exec node .output/server/index.mjs"]'),
'21a-always-500-without-stage4': lambda: (always500(), drop_stage(NORMAL,"  {\n    name: 'BFF를 SIGTERM으로")),
'21b-always-500': always500,
'22-internal-url-ignored': lambda: sub(W+'src/app/runtime-config.ts','process.env.BFF_INTERNAL_URL || ',''),
'23-middleware-without-common-headers': lambda: sub(W+'src/start.ts',"    result.response.headers.set(name, value);\n",'    void name;\n    void value;\n'),
'24-wrong-image-name': lambda: open('.t244/args','w').write('tooday-nope tooday-web'),
'25-new-source-dir-not-copied': lambda: (subprocess.run(['mkdir','-p','packages/extra'],check=True), open('packages/extra/x.ts','w').write('export const x = 1;\n'), sub(B+'src/index.ts',"import { sql } from 'kysely';","import { sql } from 'kysely';\nimport { x } from '../../../packages/extra/x.ts';\nconsole.log(x);")),
'00-none': lambda: None,
'26a-web-shell-cmd': lambda: sub(W+'Dockerfile','CMD ["node", ".output/server/index.mjs"]','CMD node .output/server/index.mjs'),
'26b-web-shell-stays': lambda: sub(W+'Dockerfile','CMD ["node", ".output/server/index.mjs"]','CMD node .output/server/index.mjs; true'),
'27-no-middleware-no-rules': lambda: (M['23-middleware-without-common-headers'](), M['06-no-route-rules']()),
}
M[sys.argv[1]]()
