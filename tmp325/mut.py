import sys
M={
'old_header':('apps/web/src/start.ts',"buildDocumentHeaders({ isProduction: import.meta.env.PROD })","(({ 'Cache-Control': _, ...rest }) => rest)(buildDocumentHeaders({ isProduction: import.meta.env.PROD }))"),
'no_cache':('apps/web/src/app/security-headers.ts',"'Cache-Control': 'no-store'","'Cache-Control': 'no-cache'"),
'static_too':('apps/web/vite.config.ts',"buildWebSecurityHeaders","buildDocumentHeaders"),
'only_200':('apps/web/src/start.ts',"    result.response.headers.set(name, value);","    if (name !== 'Cache-Control' || result.response.status === 200) result.response.headers.set(name, value);"),
'only_404':('apps/web/src/start.ts',"    result.response.headers.set(name, value);","    if (name !== 'Cache-Control' || result.response.status === 404) result.response.headers.set(name, value);"),
'prod_only':('apps/web/src/app/security-headers.ts',"'Cache-Control': 'no-store' }","...(options.isProduction ? { 'Cache-Control': 'no-store' } : {}) }"),
'dev_only':('apps/web/src/app/security-headers.ts',"'Cache-Control': 'no-store' }","...(options.isProduction ? {} : { 'Cache-Control': 'no-store' }) }"),
'common':('apps/web/src/app/security-headers.ts',"    'X-Content-Type-Options': 'nosniff',","    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',"),
}
p,a,b=M[sys.argv[1]];s=open(p).read();assert a in s;open(p,'w').write(s.replace(a,b))
