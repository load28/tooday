p='apps/web/src/features/tasks/task-detail-screen.test.tsx';s=open(p).read()
a="  const { rerender } = render(detailOf(task.id));\n  const scheduleRow = await screen.findByRole('button', { name: new RegExp(`^${t.taskDetail.time}`) });\n"
assert a in s
s=s.replace(a,"""  opened += 1;
  const probe = opened <= 2 ? await startProbe() : null;
  const { rerender } = render(detailOf(task.id));
  const scheduleRow = await screen.findByRole('button', { name: new RegExp(`^${t.taskDetail.time}`) }, { timeout: 20_000 });
  if (probe) await probe.stop(opened);
""")
s=s.replace("const caches: TaskServerCache[] = [];","""const caches: TaskServerCache[] = [];
let opened = 0;
async function startProbe() {
  const { Session } = await import('node:inspector/promises');
  const { PerformanceObserver } = await import('node:perf_hooks');
  const session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Profiler.setSamplingInterval', { interval: 500 });
  const gcs: number[] = [];
  const observer = new PerformanceObserver((list) => { for (const e of list.getEntries()) gcs.push(e.duration); });
  observer.observe({ entryTypes: ['gc'] });
  await session.post('Profiler.start');
  const at = performance.now();
  let last = at; let cpu = process.cpuUsage(); let worst = { gap: 0, cpu: 0, from: 0 };
  const watch = setInterval(() => {
    const now = performance.now(); const c = process.cpuUsage(cpu);
    if (now - last > worst.gap) worst = { gap: now - last, cpu: (c.user + c.system) / 1000, from: last - at };
    last = now; cpu = process.cpuUsage();
  }, 5);
  return { async stop(n: number) {
    const found = performance.now() - at;
    clearInterval(watch);
    const { profile } = await session.post('Profiler.stop');
    session.disconnect(); observer.disconnect();
    const byId = new Map(profile.nodes.map((node) => [node.id, node]));
    const self = new Map<string, number>(); const parent = new Map<number, number>();
    for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
    let clock = profile.startTime; const start = profile.startTime;
    const from = worst.from * 1000; const to = (worst.from + worst.gap) * 1000; const stacks = new Map<string, number>();
    profile.samples!.forEach((id, i) => {
      const dt = profile.timeDeltas![i]!; clock += dt; const rel = clock - start;
      if (rel < from || rel > to + 2000) return;
      const f = byId.get(id)!.callFrame; const name = `${f.functionName || 'anon'}@${f.url.split('/').slice(-2).join('/')}:${f.lineNumber}`;
      self.set(name, (self.get(name) ?? 0) + dt / 1000);
      let up: number | undefined = id; const line: string[] = [];
      while (up !== undefined && line.length < 40) { const c = byId.get(up)!.callFrame; line.push(`${c.functionName || 'anon'}@${c.url.split('/').pop()}`); up = parent.get(up); }
      const key = line.reverse().slice(1, 9).join(' > '); stacks.set(key, (stacks.get(key) ?? 0) + dt / 1000);
    });
    const top = (m: Map<string, number>, k: number) => [...m].sort((x, y) => y[1] - x[1]).slice(0, k).map(([f, ms]) => `${f}=${ms.toFixed(0)}`).join(' ; ');
    console.log(`M|${process.env.WHICH}|${n}|찾음 ${found.toFixed(0)}|멈춤 ${worst.gap.toFixed(0)}|그때 cpu ${worst.cpu.toFixed(0)}|시작 ${worst.from.toFixed(0)}|gc ${gcs.reduce((x, y) => x + y, 0).toFixed(0)} 최대 ${Math.max(0, ...gcs).toFixed(0)}`);
    if (worst.gap > 150) { console.log(`P|${top(self, 8)}`); console.log(`S|${top(stacks, 3)}`); }
  } };
}""")
s=s.replace("  it('상세를 연 뒤 시트를 열기 전에 바뀐 길이', async () => {","  it('상세를 연 뒤 시트를 열기 전에 바뀐 길이', { timeout: 60_000 }, async () => {",1)
open(p,'w').write(s)
