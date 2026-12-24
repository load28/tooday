import os,glob
D='apps/bff/src/modules/auth/session-cutoff-cache'
FILES=[D+'.ts']+sorted(f for f in glob.glob(D+'/*.ts') if '.test.' not in f and not f.endswith('testing.ts'))
SRC={f:open(f).read() for f in FILES}
TEST='cd apps/bff && NO_COLOR=1 bun test src/modules/auth src/change-password.test.ts src/revoke-user-sessions.test.ts src/index.test.ts src/multi-instance.test.ts src/app.test.ts src/session-store-outage.test.ts'
def m(name,old,new):
    hit=[f for f in FILES if old in SRC[f]]
    return (name,hit[0] if hit else FILES[0],old,new)
MUTANTS=[m(*x) for x in [
('encode x',"if (!exists) return 'x';","if (!exists) return 'n';"),
('encode null',"validAfterSeconds === null ? 'n' : String","validAfterSeconds === null ? '0' : String"),
('decode 자리수','{1,15}','{1,9}'),
('decode 아무 글자나',"if (!/^\\d{1,15}$/.test(raw)) return undefined;\n",''),
('규칙: 삭제 되돌림','if (!current.exists) return false;','if (!current.exists) return next.exists;'),
('규칙: 삭제 무시','if (!next.exists) return true;','if (!next.exists) return false;'),
('규칙: 같은 값 거절','next.validAfterSeconds >= current','next.validAfterSeconds > current'),
('규칙: 뒤로 감','next.validAfterSeconds >= current.validAfterSeconds','true'),
('규칙: null로 덮음','return current.validAfterSeconds === null;','return true;'),
('Lua: 삭제 되돌림',"if cur == 'x' then","if cur == 'xx' then"),
('Lua: 뒤로 감','c > n','c > n + 1000000'),
('Lua: 같은 값 거절','c > n','c >= n'),
('Lua: 삭제 무시',"if new ~= 'x' and cur","if cur"),
('Lua: 삭제 TTL',"if cur == 'x' then\n  redis.call('PEXPIRE', KEYS[1], ARGV[2])","if cur == 'x' then"),
('Lua: 옛값 TTL',"if c and n and c > n then\n    redis.call('PEXPIRE', KEYS[1], ARGV[2])","if c and n and c > n then"),
('Lua: TTL 없음',"redis.call('SET', KEYS[1], new, 'PX', ARGV[2])","redis.call('SET', KEYS[1], new)"),
('Redis: NX 없음',"String(this.ttlMs), 'NX']","String(this.ttlMs)]"),
('Redis: 쓸 수 없는 값 받음',"assertWritableCutoff(value);\n    await WRITE","await WRITE"),
('Redis: 상한 없음','return withTimeout(\n      this.redis.send(command, args),\n      this.timeoutMs,','return withTimeout(\n      this.redis.send(command, args),\n      this.timeoutMs * 1000,'),
('Redis: 스크립트에 상한 없음','(command, args) => this.send(command, args)','(command, args) => this.redis.send(command, args)'),
('Redis: 접두사',"KEY_PREFIX = 'svs:'","KEY_PREFIX = 'svs2:'"),
('Redis: 기본 상한','TIMEOUT_MS = 250','TIMEOUT_MS = 2_500'),
('LRU: 쓸 수 없는 값 받음',"assertWritableCutoff(value);\n    const current","const current"),
('LRU: 최근 사용 안 옮김','this.entries.delete(userId);\n    this.entries.set(userId, entry);\n    return entry.value;','return entry.value;'),
('LRU: fill이 덮음','if (this.live(userId)) return;\n',''),
('LRU: 옛값 TTL','if (current) this.store(userId, current.value);\n',''),
('LRU: 만료 경계','entry.expiresAt <= this.now()','entry.expiresAt < this.now()'),
('LRU: 만료 안 지움','      this.entries.delete(userId);\n      return undefined;','      return undefined;'),
('LRU: 상한 없음','this.entries.size > this.maxEntries','false'),
('LRU: 상한 하나 더','this.entries.size > this.maxEntries','this.entries.size > this.maxEntries + 1'),
('LRU: 기본 개수','MAX_ENTRIES = 50_000','MAX_ENTRIES = 5'),
('고르기: 늘 메모리','return redis ? new Redis','return !redis ? new Redis' if False else 'return redis && ttlMs < 0 ? new Redis'),
('저장소: 재시도 간격','[200, 400, 800, 1_600, 3_200, 6_400, 12_800]','[60_000]'),
('저장소: 비밀번호 바꾼 뒤 안 씀','if (replaced) {','if (false as boolean && replaced) {'),
('저장소: 안 바꿔도 씀 삭제','if (deleted) await','await'),
('저장소: 삭제를 안 씀','if (deleted) await','if (!deleted) await'),
('저장소: 삭제 값','{ exists: false, validAfterSeconds: null });\n    return deleted','{ exists: true, validAfterSeconds: 1 });\n    return deleted'),
('저장소: 적중을 안 씀','if (cached) return cached;\n',''),
('저장소: 읽기 실패 로그',"this.logCacheError('read', error);\n",''),
('저장소: 채우기 안 함','this.cache.fill(userId, fresh)','Promise.resolve()'),
('저장소: 채우기 기다림','this.cache.fill(userId, fresh).catch','await this.cache.fill(userId, fresh).catch'),
('저장소: 채우기 로그 없음',"(error: unknown) => this.logCacheError('fill', error)",'() => {}'),
('저장소: set 뒤 안 씀','await this.inner.setSessionsValidAfter(input);\n    await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });','await this.inner.setSessionsValidAfter(input);'),
('저장소: DB보다 먼저 씀','await this.inner.setSessionsValidAfter(input);\n    await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });','await this.writeThrough(input.userId, { exists: true, validAfterSeconds: input.validAfterSeconds });\n    await this.inner.setSessionsValidAfter(input);'),
('저장소: 쓰기 실패 던짐','      this.scheduleRetry(userId, 0);\n','      this.scheduleRetry(userId, 0);\n      throw error;\n'),
('저장소: 재시도 없음','      this.scheduleRetry(userId, 0);\n',''),
('저장소: 재시도 한 번만','this.scheduleRetry(userId, attempt + 1);','void attempt;'),
('저장소: 재시도 처음부터','this.scheduleRetry(userId, attempt + 1);','this.scheduleRetry(userId, attempt);'),
('저장소: 포기 로그 없음',"      this.logger.error('session_cutoff_cache_write_gave_up', { userId, attempts: attempt });\n",''),
('저장소: 덮을 것 없는데 씀','if (latest.exists && latest.validAfterSeconds === null) return;\n',''),
('저장소: 쓰기 실패 로그 없음',"this.logger.error('session_cutoff_cache_write_failed'","void ({} as Logger).error; [].push as never; ((..._: unknown[]) => {})('session_cutoff_cache_write_failed'"),
('저장소: 대체 이름',"fallback: 'database'","fallback: 'none'"),
('저장소: op 빠짐','      op,\n',''),
('저장소: backend 빠짐',"      backend: this.cache.backend,\n      fallback",'      fallback'),
('저장소: 타이머가 프로세스를 잡음','timer.unref?.();\n',''),
]]

LEFT=['Lua: 삭제 무시','Lua: TTL 없음','LRU: 만료 안 지움','LRU: 기본 개수','저장소: 포기 로그 없음','저장소: 타이머가 프로세스를 잡음','Lua: 삭제 TTL','LRU: 옛값 TTL','고르기: 늘 메모리','저장소: DB보다 먼저 씀','저장소: 덮을 것 없는데 씀','규칙: null로 덮음','Lua: 같은 값 거절','Lua: 옛값 TTL','Redis: 쓸 수 없는 값 받음','Redis: 접두사','저장소: 재시도 간격','저장소: 재시도 처음부터']
MUTANTS=[x for x in MUTANTS if x[0] in LEFT]; assert len(MUTANTS)==18
