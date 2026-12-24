T='apps/web/src/app/trpc.ts'; R='apps/web/src/router.tsx'
TEST='cd apps/web; tsc --noEmit && vitest run src/app src/routes src/entities/auth'
MUTANTS=[
('바꾸지 않음(통과해야 함)',T,'reportAccountChanged','reportAccountChanged'),
('계정이 바뀐 것을 알리지 않음',T,'ACCOUNT_CHANGED)) onAccountChanged();','ACCOUNT_CHANGED)) return;'),
('세션 상실을 알리지 않음',T,"    onSessionLost({ checkingUser: procedure === 'getCurrentUser' });\n",''),
('라우터가 계정이 바뀐 것을 무시',R,'    onAccountChanged: reopenPage,\n  });','    onAccountChanged: () => {},\n  });'),
('라우터가 세션 상실을 무시',R,'      if (checkingUser && !auth.hasUser()) return;\n      leaveForLogin();','      if (checkingUser && !auth.hasUser()) return;'),
('모르는 사용자의 확인에도 옮김',R,'      if (checkingUser && !auth.hasUser()) return;\n',''),
('사용자 확인이면 늘 무시',R,'if (checkingUser && !auth.hasUser()) return;','if (checkingUser) return;'),
('라우터가 계정 알림을 빠뜨림',R,'    onAccountChanged: reopenPage,\n  });','  });'),
]
