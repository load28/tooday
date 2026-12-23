from harness import *
H=B+'platform/config/http.ts'
def t(f): return bff([f'src/{f}.test.ts'])
run([
 ('설정 하나를 더함(필수 필드)',[(H,'export interface HttpConfig {','export interface HttpConfig {\n  addedField: number;')],TYPE),
 ('auth-abuse: 프록시 1단계를 뺌',[(B+'auth-abuse.test.ts','    trustedProxyHops: 1,\n','')],t('auth-abuse')),
 ('auth-abuse: 한도 덮어쓰기를 뺌',[(B+'auth-abuse.test.ts','    rateLimits: { ...DEFAULT_RATE_LIMITS, ...rateLimits },\n','')],t('auth-abuse')),
 ('auth-abuse: overrides를 뺌',[(B+'auth-abuse.test.ts','    ...overrides,\n','')],t('auth-abuse')),
 ('auth-abuse: emailHashSecret을 뺌',[(B+'auth-abuse.test.ts','    emailHashSecret: EMAIL_HASH_SECRET,\n','')],t('auth-abuse')),
 ('cookie-prefix: Secure를 뺌',[(B+'auth-cookie-prefix.test.ts','    cookieSecure: true,\n','')],t('auth-cookie-prefix')),
 ('cookie-prefix: 접근 쿠키 이름을 뺌',[(B+'auth-cookie-prefix.test.ts','    accessCookieName: PRODUCTION_ACCESS_COOKIE,\n','')],t('auth-cookie-prefix')),
 ('cookie-prefix: origin을 뺌',[(B+'auth-cookie-prefix.test.ts','    allowedOrigins: [WEB_ORIGIN],\n','')],t('auth-cookie-prefix')),
 ('app: overrides를 뺌',[(B+'app.test.ts','testConfig(overrides)','testConfig()')],t('app')),
 ('app.security: overrides를 뺌',[(B+'app.security.test.ts',', ...overrides })',' })')],t('app.security')),
 ('app.security: origin을 뺌',[(B+'app.security.test.ts','allowedOrigins: [WEB_ORIGIN], ','')],t('app.security')),
 ('resource-protection: 프록시 1단계를 뺌',[(B+'resource-protection.test.ts','{ trustedProxyHops: 1 }','')],t('resource-protection')),
])
