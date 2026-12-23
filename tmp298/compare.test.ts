import { writeFileSync } from 'node:fs';
import { focusManager, onlineManager } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWorld, type Version } from './world';

const MODE = process.env.CMP_MODE;
const PART = Number(process.env.CMP_PART ?? 0);
const PARTS = Number(process.env.CMP_PARTS ?? 1);
const LIMIT_MS = Number(process.env.CMP_LIMIT_MS ?? 600_000);
const real = performance.now.bind(performance);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const NAMES = ['save', 'lost', 'remote', 'settle', 'w10', 'w50', 'w500', 'w5000', 'w31000', 'fail', 'heal', 'instant', 'slow', 'hang', 'hide', 'offline', 'insights', 'period', 'summary', 'relogin'];
const ALL: Version[] = ['main', 'draft', 'new'];

async function run(version: Version, hydrated: boolean, script: { name: string; ticks: number }[]) {
  focusManager.setFocused(true);
  onlineManager.setOnline(true);
  const world = await createWorld(version, hydrated);
  for (const { name, ticks } of script) {
    await world.events[name]?.();
    for (let i = 0; i < ticks; i++) await Promise.resolve();
  }
  return world.finish();
}

const totals = new Map<string, number>();
const add = (key: string, n = 1) => totals.set(key, (totals.get(key) ?? 0) + n);
const samples = new Map<string, string[]>();
const note = (key: string, text: string) => {
  add(key);
  const list = samples.get(key) ?? [];
  if (list.length < 4) list.push(text);
  samples.set(key, list);
};
let worst = { settle: 0, script: '' };
let worstSent = { more: 0, script: '' };

async function compare(hydrated: boolean, script: { name: string; ticks: number }[]) {
  const label = `${hydrated ? 'SSR' : '빈'}:${script.map(({ name, ticks }) => (ticks ? `${name}+${ticks}` : name)).join(' ')}`;
  if (process.env.CMP_TRACE) process.stderr.write(`${label}\n`);
  const results: Record<string, any> = {};
  for (const version of ALL) {
    const r = await run(version, hydrated, script);
    results[version] = r;
    add(`${version} 실행`);
    if (r.settledMs < 0) note(`${version} 마지막 값에 닿지 못함`, label);
    if (r.insights !== r.seq || r.summary !== r.seq || r.other !== r.seq) note(`${version} 마지막 값이 서버와 다름`, `${label} ${r.insights}/${r.summary}/${r.other}/${r.seq}`);
    if (r.afterDispose) note(`${version} 세션을 끝낸 뒤 요청`, label);
    if (r.stuck) note(`${version} 끝나지 않는 일이 있음`, label);
    if (r.backwards) note(`${version} 값이 뒤로 감`, label);
    if (r.unreportedShown) note(`${version} 알린 변경보다 옛 결과를 보임`, label);
    if (r.most > 1) note(`${version} 한 집계에 산 요청이 둘 이상`, label);
    if ([r.insights, r.summary, r.other].some((value) => value !== undefined && value !== r.seq)) add(`${version} 끝에 옛 값`);
    add(`${version} 요청`, r.sent);
    add(`${version} 오류로 보인 표본`, r.errorSamples);
    add(`${version} 옛 값으로 보인 표본`, r.staleSamples);
    add(`${version} 표본`, r.samples);
    add(`${version} 끝값까지 ms 합`, Math.max(0, r.settledMs));
  }
  const { main, draft, new: now } = results;
  if (process.env.CMP_ONE) for (const version of ALL) console.log(version, JSON.stringify(results[version]));
  for (const [name, r] of [['draft', draft], ['new', now]] as const) {
    const old = (x: any) => [x.insights, x.summary, x.other].some((value) => value !== undefined && value !== x.seq);
    const empty = (x: any) => [x.insights, x.summary, x.other].includes(undefined);
    if (old(r)) note(`${name} 끝에 옛 값으로 남음`, label);
    if (empty(r) !== empty(main)) note(`${name} 처음 읽기가 실패해 빈 채 끝남이 main과 다름(${empty(r) ? '이쪽만 빔' : 'main만 빔'})`, label);
    if (r.afterDispose > main.afterDispose) note(`${name} 세션을 끝낸 뒤 요청이 main보다 많음`, label);
    if (r.unreportedShown > main.unreportedShown) note(`${name} 옛 결과를 main보다 더 보임`, label);
    if (r.backwards > main.backwards) note(`${name} 값이 main보다 더 뒤로 감`, label);
  }
  for (const [name, r] of [['draft', draft], ['new', now]] as const) {
    if (r.sent > main.sent) note(`${name} 요청이 main보다 많음`, `${label} ${main.sent}→${r.sent}`);
    if (r.errorSamples > main.errorSamples) note(`${name} 오류가 main보다 오래 보임`, `${label} ${main.errorSamples}→${r.errorSamples}`);
    if (r.settledMs > main.settledMs) note(`${name} 끝값이 main보다 늦음`, `${label} ${main.settledMs}→${r.settledMs}`);
    if (r.settledMs > main.settledMs + 1100) note(`${name} 끝값이 main보다 1.1초 넘게 늦음`, `${label} ${main.settledMs}→${r.settledMs}`);
  }
  if (main.sent > now.sent) add('new 요청이 main보다 적음');
  if (main.settledMs > now.settledMs) add('new 끝값이 main보다 빠름');
  if (main.errorSamples > now.errorSamples) add('new 오류가 main보다 짧게 보임');
  if (now.settledMs - main.settledMs > worst.settle) worst = { settle: now.settledMs - main.settledMs, script: label };
  if (now.sent - main.sent > worstSent.more) worstSent = { more: now.sent - main.sent, script: label };
}
const report = () => {
  const lines = [...totals].sort().map(([key, value]) => `${key}: ${value}`);
  for (const [key, list] of samples) if (!key.startsWith('draft')) for (const text of list) lines.push(`  예 [${key}] ${text}`);
  lines.push(`가장 늦어진 것 ${JSON.stringify(worst)}`, `요청이 가장 늘어난 것 ${JSON.stringify(worstSent)}`);
  writeFileSync(`/tmp/report-${MODE}-${PART}.txt`, lines.join('\n'));
};

it.runIf(MODE === 'short')('짧은 전수', { timeout: 3_000_000 }, async () => {
  const from = real();
  let index = 0;
  let cut = false;
  for (const hydrated of [false, true])
    for (const a of NAMES) for (const b of NAMES) for (const c of NAMES) {
      if (index++ % PARTS !== PART || cut) continue;
      if (real() - from > LIMIT_MS) cut = true;
      await compare(hydrated, [{ name: 'w50', ticks: 0 }, ...[a, b, c].map((name) => ({ name, ticks: 0 }))]);
      await compare(hydrated, [a, b, c].map((name) => ({ name, ticks: 0 })));
    }
  report();
  console.log(cut ? '시간이 다 되어 끊김' : '전수를 다 돌림', index, `${((real() - from) / 1000).toFixed(0)}초`);
  expect(true).toBe(true);
});

it.runIf(MODE === 'long')('긴 무작위', { timeout: 3_000_000 }, async () => {
  const from = real();
  let state = 1000 + PART * 7919;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const weighted = [...NAMES, 'save', 'save', 'save', 'save', 'remote', 'w10', 'w50', 'w50', 'w500', 'w500'];
  while (real() - from < LIMIT_MS) {
    const script = Array.from({ length: 30 }, () => ({ name: weighted[Math.floor(next() * weighted.length)] as string, ticks: next() < 0.3 ? Math.floor(next() * 24) : 0 }));
    await compare(next() < 0.5, script);
  }
  report();
  expect(true).toBe(true);
});

type Script = { name: string; ticks: number }[];
const stale = (x: any) => [x.insights, x.summary, x.other].some((value) => value !== undefined && value !== x.seq);
const blank = (x: any) => [x.insights, x.summary, x.other].includes(undefined);
const KINDS: Record<string, (main: any, now: any) => boolean> = {
  'main도 끝에 옛 값': (main) => stale(main),
  '새 것만 끝에 옛 값': (main, now) => stale(now) && !stale(main),
  '알린 변경보다 옛 결과를 main보다 더 보임': (main, now) => now.unreportedShown > main.unreportedShown,
  '새 것만 처음 읽기가 실패해 빔': (main, now) => blank(now) && !blank(main),
  'main만 처음 읽기가 실패해 빔': (main, now) => blank(main) && !blank(now),
  '요청이 넷 넘게 많음': (main, now) => now.sent > main.sent + 3,
  '오류가 더 오래 보임': (main, now) => now.errorSamples > main.errorSamples,
};
it.runIf(MODE === 'one')('골라 보기', { timeout: 3_000_000 }, async () => {
  const from = real();
  let state = 1000 + PART * 7919;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const weighted = [...NAMES, 'save', 'save', 'save', 'save', 'remote', 'w10', 'w50', 'w50', 'w500', 'w500'];
  const found = new Map<string, Set<string>>();
  const lines: string[] = [];
  const both = async (hydrated: boolean, script: Script) => [await run('main', hydrated, script), await run('new', hydrated, script)] as const;
  while (real() - from < LIMIT_MS) {
    let script: Script = Array.from({ length: 30 }, () => ({ name: weighted[Math.floor(next() * weighted.length)] as string, ticks: next() < 0.3 ? Math.floor(next() * 24) : 0 }));
    const hydrated = next() < 0.5;
    const original = script;
    const results = await both(hydrated, script);
    for (const [kind, matches] of Object.entries(KINDS)) {
      const seen = found.get(kind) ?? new Set<string>();
      found.set(kind, seen);
      if (seen.size >= 5 || !matches(...results)) continue;
      script = original;
      for (let again = true; again; ) {
        again = false;
        for (let i = 0; i < script.length; ) {
          const shorter = script.filter((_, index) => index !== i);
          if (matches(...(await both(hydrated, shorter)))) {
            script = shorter;
            again = true;
          } else i++;
        }
        for (let i = 0; i < script.length; i++) {
          if (script[i]?.ticks === 0) continue;
          const plain = script.map((event, index) => (index === i ? { ...event, ticks: 0 } : event));
          if (matches(...(await both(hydrated, plain)))) script = plain;
        }
      }
      const text = `${hydrated ? 'SSR' : '빈'}:${script.map(({ name, ticks }) => (ticks ? `${name}+${ticks}` : name)).join(' ')}`;
      if (seen.has(text)) continue;
      seen.add(text);
      const [main, now] = await both(hydrated, script);
      const brief = (x: any) => `값 ${x.insights}/${x.summary}/${x.other}/${x.seq} 요청 ${x.sent} 오류 ${x.errorSamples} 옛 ${x.unreportedShown} 때 ${x.sentAt.map((t: number) => t - x.sentAt[0]).join(',')}`;
      lines.push(`[${kind}] ${text}`, `    main ${brief(main)}`, `    new  ${brief(now)}`);
    }
  }
  writeFileSync(`/tmp/report-one-${PART}.txt`, lines.join('\n'));
});

it.runIf(MODE === 'table')('표', { timeout: 3_000_000 }, async () => {
  const say = console.log;
  for (const latency of [0, 20, 1000]) for (const gapMs of [0, 20, 100, 300]) for (const healthy of [false, true]) {
    const cells: string[] = [];
    for (const version of ALL) {
      const world = await createWorld(version, false);
      await world.at(200);
      world.server.healthy = healthy;
      world.server.latency = latency;
      world.stats.sent = 0;
      world.stats.sentAt = [];
      for (let i = 0; i < 20; i++) {
        world.events.save?.();
        if (gapMs) await world.at(gapMs);
      }
      await world.at(100);
      const during = world.stats.sent;
      const minute = await world.at(60_000).then(() => world.stats.sent);
      cells.push(`${version} ${during}, 1분 뒤까지 ${minute}`);
      await world.finish();
    }
    say(`${healthy ? '정상' : '집계만 503'} 답 ${latency}ms, 저장 20번 ${gapMs}ms 간격(두 집계의 요청 합): ${cells.join(' | ')}`);
  }
  for (const which of ['insights', 'summaries']) for (const version of ALL) {
    const stale: number[] = [];
    for (let ticks = 0; ticks < 40; ticks++) {
      const world = await createWorld(version, false);
      world.server.latency = 0;
      if (which === 'insights') world.events.summary?.();
      else world.events.insights?.();
      const early = ticks;
      for (let i = 0; i < early; i++) await Promise.resolve();
      world.bump();
      await world.at(5000);
      if (world.shown()[which === 'insights' ? 0 : 1] !== world.server.seq) stale.push(ticks);
      await world.finish();
    }
    say(`${which} 처음 읽기에서 마이크로태스크 n개 뒤 바뀜, 옛 값으로 굳은 n: ${version} [${stale}]`);
  }
  for (const healsAfterMs of [100, 5000]) for (const failures of [1, 5]) {
    const cells: string[] = [];
    for (const version of ALL) {
      const world = await createWorld(version, false);
      await world.at(200);
      world.server.latency = 400;
      world.server.healthy = false;
      world.events.save?.();
      for (const waitMs of [416, 1500, 400, 3000, 400, 6000, 400, 12_000, 400, 15_000].slice(0, failures * 2)) await world.at(waitMs);
      await world.at(100);
      world.events.save?.();
      await world.at(16);
      await world.at(healsAfterMs);
      const from = Date.now();
      world.server.healthy = true;
      let ms = -1;
      for (let i = 0; i < 1000 && ms < 0; i++) {
        await world.at(50);
        if (world.shown().every((n) => n === world.server.seq)) ms = Date.now() - from;
      }
      cells.push(`${version} ${(ms / 1000).toFixed(1)}초`);
      await world.finish();
    }
    say(`${failures}번 실패한 뒤 다시 읽는 중(0.4초)에 저장, ${healsAfterMs}ms 뒤 서버가 살아남, 그때부터 새 값까지: ${cells.join(' | ')}`);
  }
  for (const again of [false, true]) {
    const cells: string[] = [];
    for (const version of ALL) {
      const world = await createWorld(version, false);
      await world.at(200);
      const goal = () => world.shown().every((n) => n === world.server.seq);
      for (const which of ['둘 다']) {
        const from = Date.now();
        world.server.hangUntil = Date.now() + 100;
        world.events.save?.();
        await world.at(1016);
        if (again) world.events.save?.();
        await world.at(16);
        let ms = -1;
        for (let i = 0; i < 1000 && ms < 0; i++) {
          await world.at(100);
          if (goal()) ms = Date.now() - from;
        }
        cells.push(`${version} ${which} ${(ms / 1000).toFixed(1)}초`);
      }
      await world.finish();
    }
    say(`첫 읽기가 답이 없음, ${again ? '1초 뒤 또 저장' : '더 저장하지 않음'}: 끝값까지 ${cells.join(' | ')}`);
  }
  for (const first of ['실패', '성공'] as const) {
    const cells: string[] = [];
    for (const version of ALL) {
      const w2 = await createWorld(version, true, 1000, first === '성공');
      
      await w2.at(500);
      w2.events.save?.();
      await w2.at(50);
      w2.server.healthy = true;
      const seen: string[] = [];
      for (let i = 0; i < 30; i++) {
        await w2.at(100);
        const now = `${w2.status()}:${w2.shown()[0]}`;
        if (seen.at(-1)?.split('@')[0] !== now) seen.push(`${now}@${550 + (i + 1) * 100}`);
      }
      cells.push(`${version} ${seen.join(' ')}`);
      await w2.finish();
    }
    say(`처음 읽는 중(1초, ${first}) 0.5초에 저장한 인사이트: ${cells.join(' | ')}`);
  }
  expect(true).toBe(true);
});
