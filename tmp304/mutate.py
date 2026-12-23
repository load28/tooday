import sys
SCREENS='scripts/signed-in-screens.test.ts'
TRPC='apps/web/src/app/trpc.ts'
ROUTER='apps/web/src/router.tsx'
EVENTS='apps/bff/src/sync-events.ts'
DELETE='await page.deleteCookie(ACCESS_COOKIE, api);\n'
LOGOUT_ALL="expect(await callApi('auth.logoutAll', {})).toBe(200);\n"
LOGOUT="expect(await callApi('auth.logout', {})).toBe(200);\n"
M={
'none':[],
'delay':[(SCREENS,DELETE,DELETE+'    await Bun.sleep(1000);\n')],
'late':[(SCREENS,LOGOUT_ALL,LOGOUT_ALL+'      await Bun.sleep(3000);\n'),(SCREENS,LOGOUT,LOGOUT+'      await Bun.sleep(3000);\n')],
'ssr':[('apps/web/src/routes/_app/route.tsx','  ssr: isUserKnownToServer,\n','')],
'norefresh':[(TRPC,'const refreshed = await refreshSession();','const refreshed = false;')],
'bffaccept':[('apps/bff/src/trpc/init.ts','  if (accountChanged) throw new DomainError(DOMAIN_ERROR_CODES.ACCOUNT_CHANGED);\n','')],
'noreopen':[(ROUTER,'  onAccountChanged(reopenPage);\n',''),(ROUTER,'    accountChanged: reopenPage,\n','    accountChanged: () => {},\n')],
'tologin':[(ROUTER,'  onAccountChanged(reopenPage);\n','  onAccountChanged(leaveForLogin);\n')],
}
for path,before,after in M[sys.argv[1]]:
    s=open(path).read(); assert before in s,(path,before); open(path,'w').write(s.replace(before,after,1))
