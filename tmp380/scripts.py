import re
ROOT='apps/bff/src/'
FILES=['modules/auth/adapters/redis.ts','modules/auth/session-cutoff-cache/redis-cache.ts','platform/rate-limit/redis.ts','platform/sse-slots.ts']
PAT=re.compile(r"const (\w+) = redisScript\(\{\s*keys: \[(.*?)\],\s*args: \[(.*?)\],\s*lua: `(.*?)`,\s*\}\);",re.S)
def scripts():
    for f in FILES:
        s=open(ROOT+f).read()
        for m in PAT.finditer(s):
            yield ROOT+f,s,m,re.findall(r"'(\w+)'",m[2]),re.findall(r"'(\w+)'",m[3])
