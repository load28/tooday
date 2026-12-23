import subprocess,sys
B='apps/bff/src/'; T=B+'platform/testing.ts'
FILES='src/app.security.test.ts src/app.test.ts src/auth-abuse.test.ts src/modules/auth/password-limit.test.ts src/modules/auth/refresh-token-sweeper.test.ts src/modules/auth/session-cutoff-cache.test.ts src/modules/task/tombstone-sweeper.test.ts src/platform/db/audit-retention.test.ts src/platform/db/pool-lease.test.ts src/platform/log-throttle.test.ts src/platform/periodic-job.test.ts src/platform/rate-limit/failover.test.ts src/platform/security-events.test.ts'
def run():
    r=subprocess.run('cd apps/bff && bun test '+FILES,shell=True,capture_output=True,text=True); o=r.stdout+r.stderr
    fails=[l for l in o.splitlines() if l.startswith('(fail)')]
    return r.returncode,len(fails),[l.strip() for l in o.splitlines() if l.strip().endswith(' pass')],fails[:2]
import re
def product(name,path,rx,rep):
    s=open(path).read(); n,c=re.subn(rx,rep,s,count=1); assert c,(name); open(path,'w').write(n); code,k,p,f=run(); open(path,'w').write(s)
    print(sys.argv[1],'잡음' if code else '못 잡음',name,k,f,flush=True)
print(sys.argv[1],'기준',run(),flush=True)
product('응답 상한 때 info 줄을 하나 더 남김',B+'platform/db/pool-lease.ts',r"logger\.warn\('database_query_timeout'",r"logger.info('extra');\n      logger.warn('database_query_timeout'")
product('보안 이벤트를 info로도 남김',B+'platform/security-events.ts',r"(\w+)\.warn\(",r"\1.info('extra');\n  \1.warn(")
if sys.argv[1]=='new':
    product('도구가 수준을 바꿔 적음',T,r"record\('warn'\)",r"record('info')")
    product('도구가 필드를 버림',T,r"lines\.push\(\{ level, message, fields \}\)",r"lines.push({ level, message })")
    product('도구가 error를 버림',T,r"error: record\('error'\)",r"error: () => {}")
    product('도구가 info를 버림',T,r"info: record\('info'\)",r"info: () => {}")
