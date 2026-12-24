import subprocess, sys, re
A='apps/bff/src/modules/auth/adapters/'; R=A+'redis.ts'; S=A+'sql.ts'; M=A+'memory.ts'
PX="  redis.call('PEXPIRE', t.sessKey, t.px)\n"
MUT=[
('rotate only: session keeps absolute',R,"  sessKey = sessKey, sessionId = st.sessionId, userKey = userKey,\n})\n","  sessKey = sessKey, sessionId = st.sessionId, userKey = userKey,\n})\nredis.call('PEXPIRE', sessKey, absolute - now)\n"),
('issue only: session kept twice idle',R,"userKey = userKey,\n})\nreturn 1","userKey = userKey,\n})\nredis.call('PEXPIRE', sessKey, tonumber(px) * 2)\nreturn 1"),
('expire before add (new session has no ttl)',R,"  redis.call('SADD', t.sessKey, t.hash)\n"+PX,PX+"  redis.call('SADD', t.sessKey, t.hash)\n"),
('NX expiry',R,"redis.call('PEXPIRE', t.sessKey, t.px)","redis.call('PEXPIRE', t.sessKey, t.px, 'NX')"),
('list ttl only when missing',R,"redis.call('PTTL', t.userKey) < t.px","redis.call('PTTL', t.userKey) < 0"),
('drop superseded hashes too',R,"if redis.call('EXISTS', memberPrefix .. member) == 0 then","local v = redis.call('GET', memberPrefix .. member)\n    if not v or string.find(v, '\"superseded\":true', 1, true) then"),
('drop deletes superseded token keys',R,"then redis.call('SREM', setKey, member) end\n  end","then redis.call('SREM', setKey, member) elseif setKey ~= '' and string.find(redis.call('TYPE', memberPrefix .. member).ok, 'string') and string.find(redis.call('GET', memberPrefix .. member), '\"superseded\":true', 1, true) then redis.call('DEL', memberPrefix .. member) end\n  end"),
('drop only one per call',R,"then redis.call('SREM', setKey, member) end\n  end","then redis.call('SREM', setKey, member) return end\n  end"),
('count 10',R,"ENDED_CHECK_COUNT = 100","ENDED_CHECK_COUNT = 10"),
('count 1000',R,"ENDED_CHECK_COUNT = 100","ENDED_CHECK_COUNT = 1000"),
('count negative (repeats)',R,"ENDED_CHECK_COUNT = 100","ENDED_CHECK_COUNT = -100"),
('rotate drops user list not session',R,"dropEnded(sessKey, ARGV[8], ARGV[11])","dropEnded(userKey, ARGV[3], ARGV[11])"),
('drop deletes the whole set when an ended one is met',R,"redis.call('SREM', setKey, member) end","redis.call('DEL', setKey) end"),
('sql: superseded filter with absolute expiry',S,".where('expires_at', '>', new Date())\n      .executeTakeFirst()",".where('absolute_expires_at', '>', new Date())\n      .executeTakeFirst()"),
('sql: any unexpired row',S,"      .where('superseded_at', 'is', null)\n      .where('expires_at', '>', new Date())","      .where('expires_at', '>', new Date())"),
('sql: >= boundary',S,"      .where('expires_at', '>', new Date())","      .where('expires_at', '>=', new Date())"),
('sql: superseded only is live',S,"      .where('superseded_at', 'is', null)\n      .where('expires_at', '>'","      .where('superseded_at', 'is not', null)\n      .where('expires_at', '>'"),
('sql: no session filter',S,"      .where('session_id', '=', sessionId)\n      .where('superseded_at'","      .where('superseded_at'"),
('memory: any unexpired',M,"record.supersededAt === null && !isRefreshTokenExpired(record, now)","!isRefreshTokenExpired(record, now)"),
('memory: absolute only, last token',M,"record.supersededAt === null && !isRefreshTokenExpired(record, now)","record.supersededAt === null && record.absoluteExpiresAt > now"),
]
missed=0
for name,f,a,b in MUT:
    src=open(f).read()
    if src.count(a)!=1: print('## BADPATTERN',name,src.count(a)); missed+=1; continue
    open(f,'w').write(src.replace(a,b))
    p=subprocess.run('cd apps/bff && NO_COLOR=1 bun test src/modules/auth/adapters',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    out=p.stdout+p.stderr
    fails=[l.strip()[:150] for l in out.splitlines() if l.startswith('(fail)')]
    print('##','CAUGHT' if fails else 'MISSED',name,'|',len(fails),'|',fails[0] if fails else out[-200:]); missed+= (not fails)
    sys.stdout.flush()
print('## missed',missed)
