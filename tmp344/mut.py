import subprocess,sys
S='apps/web/src/start.ts'; H='apps/web/src/app/security-headers.ts'
OLD="  const result = await next({ context: { cspNonce } });\n  for (const [name, value] of Object.entries(documentHeaders)) {\n    result.response.headers.set(name, value);\n  }\n"
def mid(cond): return [(S,"async ({ next })","async ({ next, request })"),(S,OLD,OLD+f"  if ({cond}) result.response.headers.delete('Cache-Control');\n")]
M={
 'skip-settings':mid("new URL(request.url).pathname === '/settings'"),
 'skip-projects':mid("new URL(request.url).pathname === '/projects'"),
 'skip-login':mid("new URL(request.url).pathname === '/login'"),
 'skip-knows-user':mid("request.headers.get('cookie')?.includes('tooday_access')"),
 'skip-no-cookie':mid("!request.headers.get('cookie')?.includes('tooday_access')"),
 'private-max-age-0':[(H,"'Cache-Control': 'no-store'","'Cache-Control': 'private, max-age=0, must-revalidate'")],
}
for f,a,b in M[sys.argv[1]]:
    s=open(f).read(); assert s.count(a)==1,(f,a); open(f,'w').write(s.replace(a,b))
