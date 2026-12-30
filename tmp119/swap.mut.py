import itertools
A='apps/bff/src/modules/auth/adapters/redis.ts'; S='apps/bff/src/platform/sse-slots.ts'
TEST='cd apps/bff; NO_COLOR=1 bun test src/modules/auth/adapters src/platform/sse-slots.test.ts src/auth-refresh.test.ts src/multi-instance.test.ts'
rot=['String(now)','String(this.reuseGraceMs)','SESSION_PREFIX','String(this.idleTtlMs)','this.tokenKey(nextHash)','nextHash','USER_SESSIONS_PREFIX','TOKEN_PREFIX',"refreshKey === undefined ? '' : hashRefreshToken(refreshKey)","next.seed ?? ''",'String(ENDED_CHECK_COUNT)']
iss=['JSON.stringify(value)','String(Math.max(1, expiresAt - now))','hash','sessionId','SESSION_PREFIX','String(ENDED_CHECK_COUNT)']
join=lambda a:''.join(f'        {x},\n' for x in a)
def swaps(tag,f,a,render):
    for i,j in itertools.combinations(range(len(a)),2):
        b=a[:]; b[i],b[j]=b[j],b[i]; yield (f'{tag} {i+1}<->{j+1}',f,render(a),render(b))
MUTANTS=[('바꾸지 않음',A,join(rot),join(rot))]+list(swaps('회전',A,rot,join))+list(swaps('발급',A,iss,lambda a:'['+', '.join(a)+']'))+list(swaps('발급 키',A,['this.tokenKey(hash)','this.sessionKey(sessionId)','this.userSessionsKey(userId)'],lambda a:'['+', '.join(a)+']'))+list(swaps('폐기',A,['TOKEN_PREFIX','sessionId'],lambda a:'['+', '.join(a)+']'))+list(swaps('자리',S,['leaseId','String(max)','String(this.ttlMs)'],lambda a:'['+', '.join(a)+']'))
