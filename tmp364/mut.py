import sys
T='apps/web/src/app/trpc.ts'; R='apps/web/src/router.tsx'; F='apps/web/src/app/trpc.fixture.ts'
AC="ACCOUNT_CHANGED)) onAccountChanged();"
SL="onSessionLost({ checkingUser: procedure === 'getCurrentUser' });"
RB="      if (checkingUser && !auth.hasUser()) return;\n      leaveForLogin();\n"
FN="fetch: (input, init) => fetchWithRefresh(input, init, onSessionLost),"
M={
 't-acct-as-lost':(T,AC,"ACCOUNT_CHANGED)) onSessionLost({ checkingUser: false });"),
 't-acct-none':(T,AC,"ACCOUNT_CHANGED)) void 0;"),
 't-acct-twice':(T,AC,"ACCOUNT_CHANGED)) { onAccountChanged(); onAccountChanged(); }"),
 't-acct-any-error':(T,"if (hasAppErrorCode(error, APP_ERROR_CODES.ACCOUNT_CHANGED)) onAccountChanged();","if (error) onAccountChanged();"),
 't-lost-as-acct':(T,FN,"fetch: (input, init) => fetchWithRefresh(input, init, () => onAccountChanged()),"),
 't-lost-none':(T,SL,""),
 't-lost-twice':(T,SL,SL+SL),
 't-lost-checking-true':(T,SL,"onSessionLost({ checkingUser: true });"),
 't-lost-checking-false':(T,SL,"onSessionLost({ checkingUser: false });"),
 't-lost-only-session-client':(T,FN,"fetch: (input, init) => fetchWithRefresh(input, init, url === bffUrl(TRPC_ENDPOINT) ? onSessionLost : () => {}),"),
 't-lost-only-account-client':(T,FN,"fetch: (input, init) => fetchWithRefresh(input, init, url === bffUrl(TRPC_ENDPOINT) ? () => {} : onSessionLost),"),
 'r-swap':(R,"onAccountChanged: reopenPage,\n  });","onAccountChanged: () => leaveForLogin(),\n  });"),
 'r-lost-reopen':(R,RB,"      if (checkingUser && !auth.hasUser()) return;\n      reopenPage();\n"),
 'r-lost-none':(R,RB,""),
 'r-acct-none':(R,"onAccountChanged: reopenPage,\n  });","onAccountChanged: () => {},\n  });"),
 'r-acct-twice':(R,"onAccountChanged: reopenPage,\n  });","onAccountChanged: () => { reopenPage(); reopenPage(); },\n  });"),
 'r-lost-always-leave':(R,RB,"      leaveForLogin();\n"),
 'r-lost-checking-never':(R,RB,"      if (checkingUser) return;\n      leaveForLogin();\n"),
 'r-lost-no-user-never':(R,RB,"      if (!auth.hasUser()) return;\n      leaveForLogin();\n"),
 'r-lost-twice':(R,RB,RB+"      leaveForLogin();\n"),
 'r-omit-acct':(R,"    onAccountChanged: reopenPage,\n  });","  } as never);"),
 'r-omit-lost':(R,"    onSessionLost: ({ checkingUser }) => {\n"+RB+"    },\n    onAccountChanged: reopenPage,\n  });","    onAccountChanged: reopenPage,\n  } as never);"),
 'f-drop-listeners':(F,", ...listeners",""),
 'main-lost-twice':(R,"    if (checkingUser && !auth.hasUser()) return;\n    leaveForLogin();\n","    if (checkingUser && !auth.hasUser()) return;\n    leaveForLogin();\n    leaveForLogin();\n"),
}
if __name__=='__main__':
    root,name=sys.argv[1:]
    f,a,b=M[name]; p=root+'/'+f; s=open(p).read()
    assert s.count(a)==1,(name,s.count(a))
    open(p,'w').write(s.replace(a,b))
