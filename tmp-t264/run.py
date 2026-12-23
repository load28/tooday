import subprocess, re, sys
M=[
 ('도는 중 신호를 덮어쓰기', 'apps/web/src/entities/task/change-feed.ts', 'const { hasMore } = await readPage();\n      if (hasMore) pullAgain = true;', 'pullAgain ||= (await readPage()).hasMore;'),
 ('더 있어도 멈추기', 'apps/web/src/entities/task/change-feed.ts', 'if (hasMore) pullAgain = true;', ''),
 ('당길 수 없어도 이어 읽기', 'apps/web/src/entities/task/change-feed.ts', 'while (pullAgain && canPull())', 'while (pullAgain)'),
 ('한꺼번에 여러 번 당기기', 'apps/web/src/entities/task/change-feed.ts', 'pulling ??=', 'pulling ='),
 ('끝나도 pulling을 남기기', 'apps/web/src/entities/task/change-feed.ts', '        pulling = undefined;\n', ''),
 ('성공해도 실패를 지우지 않기', 'apps/web/src/entities/task/change-feed.ts', '      .then(clearFailure)\n', ''),
 ('성공해도 횟수를 남기기', 'apps/web/src/entities/task/change-feed.ts', '    failures = 0;\n    error.set', '    error.set'),
 ('성공해도 재시도를 남기기', 'apps/web/src/entities/task/change-feed.ts', '    clearTimeout(retryTimer);\n    retryTimer = undefined;\n    failures = 0;', '    failures = 0;'),
 ('재시도 여럿 걸기', 'apps/web/src/entities/task/change-feed.ts', '    if (retryTimer) return;\n', ''),
 ('닫힌 뒤에도 실패 알리기', 'apps/web/src/entities/task/change-feed.ts', '    if (!canPull()) return;\n    error.set', '    error.set'),
 ('재시도 뒤 타이머를 남기기', 'apps/web/src/entities/task/change-feed.ts', '    retryTimer = setTimeout(() => {\n      retryTimer = undefined;', '    retryTimer = setTimeout(() => {'),
 ('상한 바꾸기', 'apps/web/src/entities/task/change-feed.ts', 'capMs: 30_000', 'capMs: 60_000'),
 ('두 번 구독하기', 'apps/web/src/entities/task/change-feed.ts', 'if (unsubscribe || !canPull()) return;', 'if (!canPull()) return;'),
 ('못 당겨도 구독하기', 'apps/web/src/entities/task/change-feed.ts', 'if (unsubscribe || !canPull()) return;', 'if (unsubscribe) return;'),
 ('구독하고 당기지 않기', 'apps/web/src/entities/task/change-feed.ts', '      unsubscribe = subscribe(pullOrRetry);\n      pullOrRetry();', '      unsubscribe = subscribe(pullOrRetry);'),
 ('끊고 다시 잇지 못하기', 'apps/web/src/entities/task/change-feed.ts', '      unsubscribe = undefined;\n', ''),
 ('끊어도 재시도 남기기', 'apps/web/src/entities/task/change-feed.ts', '      unsubscribe = undefined;\n      clearFailure();', '      unsubscribe = undefined;'),
 ('직접 부른 실패도 다시 시도하기', 'apps/web/src/entities/task/change-feed.ts', '    pull,\n', '    pull: () => { const p = pull(); p.catch(retryLater); return p; },\n'),
 ('cache: 읽기 줄 밖에서 당기기', 'apps/web/src/entities/task/server-cache.ts', 'read(() => readPages().finally(refreshOutdatedAggregates))', 'readPages().finally(refreshOutdatedAggregates)'),
 ('cache: 실패하면 집계를 미루기', 'apps/web/src/entities/task/server-cache.ts', 'readPages().finally(refreshOutdatedAggregates)', 'readPages().then(refreshOutdatedAggregates)'),
 ('cache: 쪽마다 집계 부르기', 'apps/web/src/entities/task/server-cache.ts', '    cursor = delta.cursor;\n    return', '    cursor = delta.cursor;\n    refreshOutdatedAggregates();\n    return'),
 ('cache: 집계 표시를 남기기', 'apps/web/src/entities/task/server-cache.ts', '    aggregatesOutdated = false;\n    invalidate', '    invalidate'),
 ('cache: 다시 맞춘 뒤 당기지 않기', 'apps/web/src/entities/task/server-cache.ts', 'return { hasMore: true };', 'return { hasMore: false };'),
 ('cache: 원본이 남아도 끊기', 'apps/web/src/entities/task/server-cache.ts', 'if (sourceCount === 0) feed.disconnect();', 'feed.disconnect();'),
 ('cache: 원본이 없어도 당기기', 'apps/web/src/entities/task/server-cache.ts', ' && sourceCount > 0,', ','),
 ('cache: 커서 없이 당기기', 'apps/web/src/entities/task/server-cache.ts', ' && cursor !== null', ''),
 ('cache: 끝난 세션에서 당기기', 'apps/web/src/entities/task/server-cache.ts', '!abort.signal.aborted && cursor', 'cursor'),
 ('cache: SSR에서도 잇기', 'apps/web/src/entities/task/server-cache.ts', 'if (options.realtime !== false) feed.connect();', 'feed.connect();'),
 ('cache: 끝낼 때 끊지 않기', 'apps/web/src/entities/task/server-cache.ts', '      feed.disconnect();\n      for', '      for'),
 ('신호를 읽기 전에 지우지 않기', 'apps/web/src/entities/task/change-feed.ts', '      pullAgain = false;\n', ''),
 ('도는 중 신호 잊기', 'apps/web/src/entities/task/change-feed.ts', '    pullAgain = true;\n    pulling ??=', '    pulling ??='),
 ('실패 간격을 늘리지 않기', 'apps/web/src/entities/task/change-feed.ts', '    failures += 1;\n', ''),
 ('성공해도 오류를 남기기', 'apps/web/src/entities/task/change-feed.ts', '    failures = 0;\n    error.set(() => null);', '    failures = 0;'),
 ('실패를 알리지 않기', 'apps/web/src/entities/task/change-feed.ts', '    error.set(() => reason);\n', ''),
 ('끊을 때 구독을 닫지 않기', 'apps/web/src/entities/task/change-feed.ts', '      unsubscribe?.();\n', ''),
 ('구독만 하고 신호에 당기지 않기', 'apps/web/src/entities/task/change-feed.ts', 'subscribe(pullOrRetry)', 'subscribe(() => {})'),
 ('시작 간격 바꾸기', 'apps/web/src/entities/task/change-feed.ts', 'baseMs: 3000', 'baseMs: 6000'),
 ('도는 중 실패해도 pulling 남기기', 'apps/web/src/entities/task/change-feed.ts', '      .then(clearFailure)\n      .finally(() => {\n        pulling = undefined;\n      });', '      .then(clearFailure)\n      .then(() => {\n        pulling = undefined;\n      });'),
 ('cache: 업무 변경을 세지 않기', 'apps/web/src/entities/task/server-cache.ts', ' || delta.tasks.some(isUnreported);', ';'),
 ('cache: 프로젝트 변경을 세지 않기', 'apps/web/src/entities/task/server-cache.ts', 'delta.projects.some(isUnreportedProject) || ', ''),
 ('cache: 앞쪽의 변경을 잊기', 'apps/web/src/entities/task/server-cache.ts', 'aggregatesOutdated ||= ', 'aggregatesOutdated = '),
 ('cache: 반영 뒤에 커서를 옮기지 않기', 'apps/web/src/entities/task/server-cache.ts', '    cursor = delta.cursor;\n', ''),
 ('cache: 남은 쪽 버리기', 'apps/web/src/entities/task/server-cache.ts', 'return { hasMore: delta.hasMore };', 'return { hasMore: false };'),
 ('cache: 만료를 실패로 알리기', 'apps/web/src/entities/task/server-cache.ts', '      await resync();\n      return { hasMore: true };', '      throw error;'),
 ('cache: 원본이 모두 끝나도 끊지 않기', 'apps/web/src/entities/task/server-cache.ts', '    if (sourceCount === 0) feed.disconnect();\n', ''),
 ('cache: 신호를 넘기지 않기', 'apps/web/src/entities/task/server-cache.ts', 'transport.subscribe(onSignal)', 'transport.subscribe(() => {})'),
]
shard, of = int(sys.argv[1]), int(sys.argv[2])
print('TOTAL', len(M))
T='cd apps/web && bunx --no-install vitest run '
def sh(cmd):
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    return r.returncode, re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
code,out=sh(T+'src/entities/task --exclude "**/tmp-*"')
print('BASE',code,re.findall(r'Tests .*',out)); assert code==0,out[-3000:]
for i,(n,f,a,b) in enumerate(M):
    if i%of!=shard: continue
    s=open(f).read()
    open(f,'w').write(s.replace(a,b,1))
    code,out=sh('timeout 90 bash -c \''+T+'src/entities/task --exclude "**/tmp-*"\'')
    d,dout=sh('timeout 90 bash -c \''+'export SEEDS=30; '+T+'src/entities/task/tmp-differential\'')
    ty,tout=sh('cd apps/web && bunx --no-install tsc --noEmit')
    open(f,'w').write(s)
    fails=list(dict.fromkeys(re.findall(r'FAIL\s+src/entities/task/(.{0,110})',out)))
    print(f"RESULT {'caught' if code else 'SURVIVED'} types={'error' if ty else 'ok'} diff={'caught' if d else 'survived'}{' TIMEOUT' if 124 in (code,d) else ''} [{n}] {re.findall(r'Tests .*',out)[:1]} {fails[:3]}",flush=True)
