import { readFileSync } from 'node:fs';
const run = (locale) => { const a = performance.now(); const c = process.cpuUsage(); const f = process.resourceUsage(); new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()); const d = process.cpuUsage(c); const g = process.resourceUsage(); return `${locale} ${(performance.now() - a).toFixed(0)}ms cpu ${((d.user + d.system) / 1000).toFixed(0)}ms 디스크에서 읽은 페이지 폴트 ${g.majorPageFault - f.majorPageFault} 블록 ${g.fsRead - f.fsRead}`; };
console.log(`I|${process.version}|${run('ko')}|${run('ko')}|${run('en')}`);
