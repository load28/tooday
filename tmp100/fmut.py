import sys
M={'none':[],
'ssr':[('apps/web/src/routes/_app/route.tsx',"  ssr: isUserKnownToServer,\n","")],
'norefresh':[('apps/web/src/app/trpc.ts',"const refreshed = await refreshSession();","const refreshed = false;")],
'bffaccept':[('apps/bff/src/trpc/init.ts',"  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);\n","")],
'noreopen':[('apps/web/src/router.tsx',"  onAccountChanged(reopenPage);\n",""),('apps/web/src/router.tsx',"    accountChanged: reopenPage,\n","    accountChanged: () => {},\n")],
'delay':[('scripts/signed-in-screens.test.ts',"await page.deleteCookie(ACCESS_COOKIE, api);\n","await page.deleteCookie(ACCESS_COOKIE, api);\n    await Bun.sleep(1000);\n")],
}
for p,a,b in M[sys.argv[1]]:
    s=open(p).read(); assert a in s,(p,a); open(p,'w').write(s.replace(a,b,1))
