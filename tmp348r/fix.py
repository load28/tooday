import re
p='apps/bff/src/modules/auth/session-cutoff-cache/testing.ts';s=open(p).read()
a="      { when: '더 늦은 값으로 덮으면'"
assert a in s
s=s.replace(a,"      { when: 'cutoff 없음을 덮으면', before: NONE, write: at(100), kept: at(100) },\n"+a)
b="if (before) await cache.set('u1', before);"
assert b in s
s=s.replace(b,b.replace('.set','.fill'));open(p,'w').write(s)
p='apps/bff/src/change-password.test.ts';s=open(p).read()
i=s.index("it('새 세션 발급이 실패하면 500")
t=s[i:].replace("const { a, b } = await cluster();","const { a, b, userId, sseClosures } = await cluster();",1).replace("    expect(a.messages).toContain('auth_password_changed');","    expect(sseClosures).toEqual([userId]);\n    expect(a.messages).toContain('auth_password_changed');",1)
open(p,'w').write(s[:i]+t)
