p='apps/web/src/router.tsx'; s=open(p).read()
a="""  transport.onSessionLost(() => {
    void"""
assert a in s
open(p,'w').write(s.replace(a,"""  transport.onSessionLost(() => {
    if (!taskCacheSession.userId) return;
    void"""))
