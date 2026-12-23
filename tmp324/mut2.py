import re
exec(open('tmp324/mut.py').read().split('M=[')[0])
import sys,subprocess
M=[
('다시 맞추기 시작할 때만 알림',SV,[("    const snapshots = [await fetchSnapshot({ kind: 'projects' })];","    scopes.readPendingAgain();\n    const snapshots = [await fetchSnapshot({ kind: 'projects' })];"),("    // 받는 중인 범위의 답은 커서가 건너뛴 삭제를 모를 수 있다.\n    scopes.readPendingAgain();\n","")]),
('받는 중인 범위 하나만 다시',HS,[("if (entry.pending) entry.outdated = true;","if (entry.pending) { entry.outdated = true; break; }")]),
('받는 중인 범위 다시 읽기는 한 번뿐',HS,[("      entry.outdated = false;\n      const snapshot","      const snapshot"),("    } while (entry.outdated);","      if (!entry.outdated) break;\n      entry.outdated = false;\n      await install(await fetch(entry.scope));\n      break;\n    } while (true);")]),
('이른 답을 넣지 않고 버림',HS,[("      await install(snapshot);\n","      if (!entry.outdated) await install(snapshot);\n")]),
('받아 둔 범위 표시를 첫 답에 함',HS,[("      await install(snapshot);\n    }","      await install(snapshot);\n      markLoaded(entry.scope);\n    }")]),
('다시 받을 때는 버려졌는지 안 봄',HS,[("      if (!isHeld(entry)) return;\n","      if (!entry.outdated && !isHeld(entry)) return;\n")]),
('물러나면 연결만',SV,[("    if (rewinds && realtime) feed.pullOrRetry();","    if (rewinds) connect();")]),
('첫 답의 커서만',SV,[("Math.min(...snapshots.map((snapshot) => snapshot.cursor))","snapshots[0]?.cursor ?? 0")]),
('다시 맞추기: 마지막 답의 커서만',SV,[("Math.min(...snapshots.map((snapshot) => snapshot.cursor))","snapshots.at(-1)?.cursor ?? 0")]),
('다른 범위: 받는 중인 것도 침',SV,[("const others = scopes.loaded().filter((scope) => !asked.includes(scope));","const others = scopes.loaded().filter((scope) => !asked.includes(scope) && asked.length < 2);")]),
('있던 행을 다시 안 거름',SV,[("{ ...held, tasks: held.tasks.filter(({ id }) => onlyHere.has(id)) }","held")]),
('범위를 받을 때 프로젝트는 안 뺌',SV,[("{ ...held, tasks: held.tasks","{ projects: [], tasks: held.tasks")]),
('정리를 다시 읽기 다 끝난 뒤가 아니라 첫 것에만',SV,[("      overtaken.delete(action);\n      prune();\n","      const last = overtaken.size === 1;\n      overtaken.delete(action);\n      if (!last) prune();\n")]),
('다시 읽기: 커서가 덜 갔는데도 함',SV,[("    const { hasMore } = await cursor.advance(pullChanges);\n    if (!hasMore) await","    let more = false;\n    const { hasMore } = await cursor.advance(async (from) => { const page = await pullChanges(from); more = page.hasMore; return page; });\n    if (!more) await")]),
('당기는 사이의 기억을 당긴 뒤 지움',SC,[("      earliestInstalled = Number.POSITIVE_INFINITY;\n      const pulled = await pull(cursor ?? 0);\n      cursor = Math.min(pulled.cursor, earliestInstalled);","      const pulled = await pull(cursor ?? 0);\n      cursor = Math.min(pulled.cursor, earliestInstalled);\n      earliestInstalled = Number.POSITIVE_INFINITY;")]),
('커서: 당길 때의 물러남은 알리지 않음',SC,[("return rewinds;","return rewinds && earliestInstalled === seq && cursor === seq && false || (rewinds && earliestInstalled !== seq);")]),
('서버 렌더 커서는 첫 것',SV,[("    const rewinds = cursor.installed(snapshot.cursor);","    const rewinds = (realtime || cursor.current() === null) && cursor.installed(snapshot.cursor);")]),
('다시 맞추기 뒤 당기기 끝',SV,[("cursor: await resync(), hasMore: true","cursor: await resync(), hasMore: scopes.loaded().length > 1")]),
('늦은 답이 와도 바로 안 당김',SV,[("        overtaken.add(action);\n        feed.pullOrRetry();\n","        overtaken.add(action);\n")]),
('끝남을 안 알림',CF,[("      .finally(onPulled)\n","")]),
('스냅샷 둘을 차례로(프로젝트 먼저)',SV,[("    await Promise.all([openCollection(taskView(scope)), openProjects()]);","    await openProjects();\n    await openCollection(taskView(scope));")]),
('스냅샷 둘을 차례로(범위 먼저)',SV,[("    await Promise.all([openCollection(taskView(scope)), openProjects()]);","    await openCollection(taskView(scope));\n    await openProjects();")]),
]
exec('def run(name):'+open('tmp324/mut.py').read().split('def run(name):')[1])
