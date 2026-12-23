from harness import *
def t(f): return bff([f'src/{f}.test.ts'])
def drop(f,name,a,b=''): return (f'{f}: {name}',[(B+f+'.test.ts',a,b)],t(f))
def baseline(f): return (f'{f}: 바꾸지 않음(통과해야 함)',[],t(f))
FILES=['app','app.security','auth-abuse','auth-cookie-prefix','resource-protection']
run([baseline(f) for f in FILES])
run([
 drop('auth-abuse','jwtSecret을 뺌','    jwtSecret: JWT_SECRET,\n'),
 drop('auth-abuse','emailHashSecret을 뺌','    emailHashSecret: EMAIL_HASH_SECRET,\n'),
 drop('auth-abuse','프록시 1단계를 뺌','    trustedProxyHops: 1,\n'),
 drop('auth-abuse','한도 덮어쓰기를 뺌','    rateLimits: { ...DEFAULT_RATE_LIMITS, ...rateLimits },\n'),
 drop('auth-abuse','overrides를 뺌','    ...overrides,\n'),
 drop('auth-cookie-prefix','origin을 뺌','    allowedOrigins: [WEB_ORIGIN],\n'),
 drop('auth-cookie-prefix','접근 쿠키 이름을 뺌','    accessCookieName: PRODUCTION_ACCESS_COOKIE,\n'),
 drop('auth-cookie-prefix','갱신 쿠키 이름을 뺌','    refreshCookieName: PRODUCTION_REFRESH_COOKIE,\n'),
 drop('auth-cookie-prefix','Secure를 뺌','    cookieSecure: true,\n'),
 drop('app','overrides를 뺌','testConfig(overrides)','testConfig()'),
 drop('app.security','origin을 뺌','allowedOrigins: [WEB_ORIGIN], '),
 drop('app.security','overrides를 뺌',', ...overrides })',' })'),
 drop('resource-protection','프록시 1단계를 뺌','{ trustedProxyHops: 1 }'),
])
