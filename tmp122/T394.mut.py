H='apps/web/src/app/ssr-headers.ts';R='apps/web/src/router.tsx'
TEST='cd apps/web && tsc --noEmit && vitest run src/app src/router.test.ts src/entities/auth'
MUTANTS=[
('고침을 뺌',R,"      if (!(await receivesSessionCookies())) return { user: null };\n",""),
('늘 안 물음',R,"      if (!(await receivesSessionCookies())) return { user: null };\n","      if (typeof window === 'undefined') return { user: null };\n"),
('포트까지 견줌',H,"?.hostname","?.host"),
('출처를 견줌',H,"URL.parse(address)?.hostname","URL.parse(address)?.origin"),
('글자로 견줌',H,"hostnameOf(`http://${host}`) === hostnameOf(publicBffUrl())","publicBffUrl().includes(host.split(':')[0] ?? '')"),
('하위 도메인도 같다고 봄',H,"hostnameOf(`http://${host}`) === hostnameOf(publicBffUrl())","hostnameOf(publicBffUrl())?.endsWith(hostnameOf(`http://${host}`) ?? ' ') === true"),
('뒤집음',H,"`) === hostnameOf","`) !== hostnameOf"),
('Host를 모르면 안 물음',H,"host === undefined || ","host !== undefined && "),
('내부 주소와 견줌',H,"publicBffUrl()","requestBffUrl()"),
]
