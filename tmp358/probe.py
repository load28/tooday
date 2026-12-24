import re,subprocess,sys
sys.path.insert(0,'tmp358')
from muts import MUTANTS
P='apps/web/src/app/day-change.test.tsx'
s=open(P).read()
s=s.replace("if (!state.online) throw","if (!state.online || (state.losesUser && procedure === 'auth.getCurrentUser')) throw").replace("losesAnswers: false }","losesAnswers: false, losesUser: false }")
s+='''
describe('probe', () => {
  it.each([
    { path: '/insights', hours: 1.1, down: 'online' }, { path: '/insights', hours: 9, down: 'online' },
    { path: '/today', hours: 1.1, down: 'online' }, { path: '/today', hours: 9, down: 'online' },
    { path: '/today', hours: 9, down: 'losesUser' }, { path: '/insights', hours: 9, down: 'losesUser' },
  ])('$path $hours $down', async ({ path, hours, down }) => {
    const { state, asked, leaveOpenFor } = await open(path);
    await step(2000);
    const users = asked('auth.getCurrentUser').length;
    if (down === 'online') state.online = false; else state.losesUser = true;
    await leaveOpenFor(hours);
    await step(20_000);
    process.stdout.write(`## ${path} ${hours}시간 ${down === 'online' ? '연결 없음' : '사용자 확인만 실패'} | 사용자 확인 요청 ${asked('auth.getCurrentUser').length - users} | ${document.body.innerText ?? document.body.textContent?.slice(0, 160)}\\n`);
    state.online = true; state.losesUser = false;
    await step(60_000);
    process.stdout.write(`##   회복 뒤 | ${document.body.textContent?.slice(0, 90)}\\n`);
  });
});
'''
def run(label):
    r=subprocess.run(['bunx','--no-install','vitest','run','src/app/day-change','-t','probe'],cwd='apps/web',capture_output=True,text=True)
    print('@@',label); print('\n'.join(l for l in (r.stdout+r.stderr).splitlines() if '## ' in l or 'Tests ' in l),flush=True)
open(P,'w').write(s)
run('이 PR')
for name,edits in MUTANTS:
    if '라우터를 다시' in name:
        for f,a,b in edits:
            t=open(f).read(); assert a in t; open(f,'w').write(t.replace(a,b))
run('라우터를 다시 돌림')
