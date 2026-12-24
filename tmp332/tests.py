p='apps/web/src/entities/task/server-cache.test.ts'; s=open(p).read()
i=s.index("  it('진행 중 액션은 화면 구독이 없어도 GC에 중단되지 않는다'"); j=s.index("  it('프로젝트를 보는 동안 만료한 주간 전용 데이터만 해제한다'")
b=s[i:j]; a="    await vi.advanceTimersByTimeAsync(150);\n    expect(data.tasks."
import re
c=re.sub(r"advanceTimersByTimeAsync\(150\);(\n    expect\(data\.tasks\.(?:get\(task\.id\)\?\.title|status\)\.not))",r"advanceTimersByTimeAsync(250);\1",b)
assert c.count('(250)')==3,c.count('(250)')
s=s[:i]+c+s[j:]
k="  it('데이터를 읽지 않은 SSR 화면의 복원은 빈 프로젝트를 확정하지 않는다'"
assert s.count(k)==1
s=s.replace(k,"""  it('데이터를 읽지 않은 SSR 화면의 복원은 화면이 열기 전에 묻지 않는다', async () => {
    vi.useFakeTimers();
    const remote = server();
    make(remote.transport, { initial: make(remote.transport).dehydrate() });
    await vi.advanceTimersByTimeAsync(0);
    expect(remote.transport.snapshot).not.toHaveBeenCalled();
  });

"""+k)
open(p,'w').write(s)
