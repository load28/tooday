import { appendFileSync } from 'node:fs';
let last = performance.now(), lags: number[] = [];
setInterval(() => { const n = performance.now(); lags.push(n - last - 2); last = n; }, 2).unref();
setInterval(() => { const s = lags.sort((a, b) => a - b); lags = []; if (s.length) appendFileSync('/tmp/lag.txt', `${Date.now()} ${s[Math.floor(s.length * 0.99)]!.toFixed(1)} ${s.at(-1)!.toFixed(1)} ${s.filter((x) => x > 20).length}\n`); }, 500).unref();
