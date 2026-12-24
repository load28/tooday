s=open('det.ts').read()
i=s.index("  '손가락 둘'"); j=s.index("};\nconst run",i)
s=s[:i]+"""  '손가락 둘': async () => { const P = (type: string, ...p: [number, number][]) => page.send('Input.dispatchTouchEvent', { type, touchPoints: p.map(([dx, id]) => ({ x: x + dx, y, id })) }); await P('touchStart', [0, 0]); await frames(5, 1000 / 60); await P('touchStart', [0, 0], [20, 1]); await frames(5, 1000 / 60); await P('touchMove', [20, 1]); await frames(10, 1000 / 60); await P('touchEnd'); await frames(30, 1000 / 60); },
"""+s[j:]
k=s.index("const uniq =")
s=s[:k]+"""const groups = new Map<string, Record<string, number>>();
for (let i = 0; i < 14; i++) for (const b of i % 2 ? names : [...names].reverse()) { const r = await run(b, '손가락 둘'); const k = Bun.hash(JSON.stringify([r.frames, r.events, r.kf])).toString(16) + ' ' + r.events.join(',') + ' WAAPI ' + r.kf.length; const g = groups.get(k) ?? {}; g[b] = (g[b] ?? 0) + 1; groups.set(k, g); }
for (const [k, g] of groups) console.log('## 손가락 둘', JSON.stringify(g), k);
await chrome.close(); process.exit(0);
"""
open('two.ts','w').write(s)
