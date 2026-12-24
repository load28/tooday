p='apps/web/src/routes/_app/_tabs/today/route.tsx'; s=open(p).read()
a="(day) => taskCacheSession.get(user.id).preload({ kind: 'range', ...weekRange(day) })"; assert a in s
s=s.replace(a,"async () => {}").replace("<TodayScreen today={today} />","<TodayScreen key={today} today={today} />")
open(p,'w').write(s)
