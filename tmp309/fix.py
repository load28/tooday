def sub(p,a,b):
    s=open(p).read(); assert s.count(a)==1,(a,s.count(a)); open(p,'w').write(s.replace(a,b))
T='apps/web/src/app/trpc.ts'; R='apps/web/src/router.tsx'
sub(T,"  onSessionLost: () => void,\n): Promise<Response>","  onSessionLost: (lost: { confirming: boolean }) => void,\n): Promise<Response>")
sub(T,"    onSessionLost();\n","    onSessionLost({ confirming: String(input).includes('auth.getCurrentUser') });\n")
sub(T,"onSessionLost(listener: () => void): () => void;","onSessionLost(listener: (lost: { confirming: boolean }) => void): () => void;")
sub(T,"new Set<() => void>()","new Set<(lost: { confirming: boolean }) => void>()")
sub(T,"const dropSessionUser = (): void => {\n    for (const listener of sessionLostListeners) listener();","const dropSessionUser = (lost: { confirming: boolean }): void => {\n    for (const listener of sessionLostListeners) listener(lost);")
sub(R,"transport.onSessionLost(() => {\n    if (!taskCacheSession.userId) return;","transport.onSessionLost(({ confirming }) => {\n    if (confirming && !taskCacheSession.userId) return;")
