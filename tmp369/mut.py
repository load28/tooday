import subprocess
F='packages/shared/src/fields.ts';T='packages/shared/src/task.test.ts'
C='!Number.isNaN(date.getTime()) && date.toISOString().startsWith(isoDate)'
P='date.getDate() === Number(isoDate.slice(8))'
t=open(T).read()
t+='''
describe('시간대', () => {
  const before = process.env.TZ;
  afterEach(() => {
    process.env.TZ = before ?? 'UTC';
  });
  it.each(['Asia/Seoul', 'America/New_York'])('%s에서도 달력에 있는 날만 받는다', (zone) => {
    process.env.TZ = zone;
    expect(new Date(2026, 0, 1).getUTCHours()).not.toBe(0);
    const accepted = ['2026-02-28', '2026-03-01', '2026-02-30'].filter((date) => ok(createTaskRequestSchema, { ...validTask, date }));
    expect(accepted).toEqual(['2026-02-28', '2026-03-01']);
  });
});
'''
t=t.replace("import { describe, expect, it } from 'bun:test'","import { afterEach, describe, expect, it } from 'bun:test'")
open(T,'w').write(t)
for name,prs in [('바꾸지 않음',[]),('UTC로 읽고 로컬 날로 견줌',[(C,P)]),('로컬 자정으로 읽고 UTC로 다시 적음',[('new Date(isoDate)','new Date(`${isoDate}T00:00`)')])]:
    src=s=open(F).read()
    for a,b in prs: assert a in s; s=s.replace(a,b)
    open(F,'w').write(s)
    r=subprocess.run('cd packages/shared && NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True)
    open(F,'w').write(src)
    print(f"## [tz] {name} | {'잡음' if r.returncode else '통과'} | "+' // '.join(l.strip()[:90] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l or 'error:' in l),flush=True)
