A='apps/bff/src/modules/auth/adapters/redis.ts';P='apps/bff/src/platform/redis/script.ts';C='apps/bff/src/modules/auth/session-cutoff-cache/redis-cache.ts'
TEST='cd apps/bff; (tsc --noEmit -p . | sed "s/^/(fail) tsc /"; exit ${PIPESTATUS[0]}) && NO_COLOR=1 bun test src/platform/redis src/platform/sse-slots.test.ts src/platform/rate-limit src/modules/auth/adapters src/modules/auth/session-cutoff-cache'
MUTANTS=[('바꾸지 않음',A,'nextSeed: next.seed','nextSeed: next.seed'),
('값 하나 빠뜨림',A,"        graceMs: this.reuseGraceMs,\n",""),
('이름 틀림(부르는 곳)',A,"graceMs: this.reuseGraceMs","grace: this.reuseGraceMs"),
('없는 이름을 더함',C,"ttlMs: this.ttlMs }","ttlMs: this.ttlMs, ttl: 1 }"),
('이름 틀림(Lua)',A,"tonumber(graceMs)","tonumber(graceMS)"),
('선언에서 빠뜨림',A,"    'graceMs',\n",""),
('선언의 순서를 바꿈(뜻이 같음)',A,"    'nowMs',\n    'graceMs',\n","    'graceMs',\n    'nowMs',\n"),
('인자를 먼저 보냄',P,"[...keys, ...args].map","[...args, ...keys].map"),
('받은 순서로 보냄',P,"[...keys, ...args].map((name) => String(values[name]))","Object.values(values).map(String)"),
('KEYS에서 인자를 꺼냄',P,"declareLocals(args, 'ARGV')","declareLocals(args, 'KEYS')"),
('키 수를 틀림',P,"String(keys.length)","String(keys.length + args.length)"),
]
