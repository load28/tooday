import subprocess, sys, re, os
variant, part = sys.argv[1], sys.argv[2]
k, n = map(int, part.split('/'))
B = 'apps/bff/src/platform/redis-sync-broker.ts'; M = 'apps/bff/src/platform/sync-message.ts'
def read(p): return open(p).read()
def write(p, s): open(p, 'w').write(s)
if variant != 'T400':
    write(B, read('tmp400/main-broker.ts.txt')); write(M, read('tmp400/main-message.ts.txt'))
if variant == 'two':
    s = read(B); a = "        this.local.publishSeatTaken(message);\n        break;\n"
    assert s.count(a) == 1
    write(B, s.replace(a, a + "      default:\n        message satisfies never;\n"))
SEAT = "  v.object({ ...envelope, type: v.literal('seat-taken'), leaseId: syncIdSchema }),\n"
KIND = (M, SEAT, SEAT + "  v.object({ ...envelope, type: v.literal('renamed') }),\n")
KINDF = (M, SEAT, SEAT + "  v.object({ ...envelope, type: v.literal('renamed'), leaseId: syncIdSchema }),\n")
e = 'event' if variant == 'T400' else 'message'
C = "      case 'change':\n        this.local.notify(%s.userId);\n        break;\n" % e
R = "      case 'revoked':\n        this.local.publishSessionsRevoked(%s.userId);\n        break;\n" % e
S = "      case 'seat-taken':\n        this.local.publishSeatTaken(%s);\n        break;\n" % e
END = "  onSeatTaken(listener: SeatTakenListener): () => void {\n"
SEND = '종류를 더하고 받는 쪽은 적고, 보내는 메서드가 this.publish로 보내기만 함'
CASE = (B, S, S + "      case 'renamed':\n        this.local.notify(%s.userId);\n        break;\n" % e)
SENDER = (B, END, "  publishRenamed(userId: string): void {\n    this.publish({ v: 1, origin: this.instanceId, type: 'renamed', userId });\n  }\n\n" + END)
base = [
 ('고치지 않음', []),
 ('종류를 스키마에만 더함', [KIND]),
 ('필드가 있는 종류를 스키마에만 더함', [KINDF]),
 ('change의 case를 지움', [(B, C, '')]),
 ('revoked의 case를 지움', [(B, R, '')]),
 ('seat-taken의 case를 지움', [(B, S, '')]),
]
if variant == 'T400':
    DEF = "      default:\n        event satisfies never;\n"
    PUB = "    const message: SyncMessage = { v: 1, origin: this.instanceId, ...event };\n    this.deps.publisher.publish(this.channel, JSON.stringify(message)).catch((error: unknown) => {\n      this.logError('sync_broker_publish_failed', error);\n    });\n"
    DEL = "    this.deliverLocally(event);\n"
    REC = "    this.deliverLocally(message);\n"
    MUT = base + [
     ('종류와 보내는 메서드만 더함(case 없음)', [KIND, (B, END, "  publishRenamed(userId: string): void {\n    this.broadcast({ type: 'renamed', userId });\n  }\n\n" + END)]),
     (SEND, [KIND, CASE, SENDER]),
     ('종류를 더하고 받는 쪽은 적고, 보내는 메서드가 연결을 직접 불러 보내기만 함', [KIND, CASE, (B, END, "  publishRenamed(userId: string): void {\n    void this.deps.publisher.publish(this.channel, JSON.stringify({ v: 1, origin: this.instanceId, type: 'renamed', userId }));\n  }\n\n" + END)]),
     ('발행 실패를 경고로 남기지 않음', [(B, "      this.logError('sync_broker_publish_failed', error);\n", "      void error;\n")]),
     ('default를 지움', [(B, DEF, '')]),
     ('default를 지우고 종류를 스키마에만 더함', [(B, DEF, ''), KIND]),
     ('revoked의 break를 지움', [(B, R, R.replace("        break;\n", ''))]),
     ('폐기를 변경으로 전함', [(B, R, R.replace('publishSessionsRevoked', 'notify'))]),
     ('내 Pod에 안 전함', [(B, DEL, '')]),
     ('Redis로 안 보냄', [(B, PUB, '')]),
     ('Redis로 먼저 보내고 내 Pod에 전함', [(B, DEL + PUB, PUB + DEL)]),
     ('받은 것을 안 전함', [(B, REC, '')]),
     ('받은 것을 다시 퍼뜨림', [(B, REC, "    this.broadcast(message);\n")]),
     ('자기가 보낸 것을 또 받음', [(B, ' || message.origin === this.instanceId', '')]),
     ('자리 알림을 폐기로 보냄', [(B, "this.broadcast({ type: 'seat-taken', ...seat });", "this.broadcast({ type: 'revoked', userId: seat.userId });")]),
     ('Omit을 합집합에 바로 씀', [(M, 'WithoutEnvelope<SyncMessage>;', "Omit<SyncMessage, 'v' | 'origin'>;")]),
    ]
else:
    MUT = base + [
     (SEND, [KIND, CASE, SENDER]),
     ('Redis로 먼저 보내고 내 Pod에 전함', [(B, "    this.local.publishSessionsRevoked(userId);\n    this.publish({ v: 1, origin: this.instanceId, type: 'revoked', userId });\n", "    this.publish({ v: 1, origin: this.instanceId, type: 'revoked', userId });\n    this.local.publishSessionsRevoked(userId);\n")]),
    ]
T = ['redis-sync-broker', 'sync-message', 'sync-broker', 'sse-seat']
tests = [f'src/platform/{t}.test.ts' for t in T] + ['src/multi-instance.test.ts', 'src/auth-abuse.test.ts']
tsc = os.path.abspath('node_modules/.bin/tsc')
for i, (name, edits) in enumerate(MUT):
    if i % n != k: continue
    orig = {f: read(f) for f in (B, M)}
    ok = True
    for f, a, b in edits:
        s = read(f)
        if s.count(a) != 1: ok = False; print(f'M|{variant}|못 만듦|{name}|{s.count(a)}'); break
        write(f, s.replace(a, b))
    if ok:
        t = subprocess.run([tsc, '--noEmit', '-p', '.'], cwd='apps/bff', capture_output=True, text=True)
        try:
            r = subprocess.run(['bun', 'test', *tests], cwd='apps/bff', capture_output=True, text=True, timeout=300)
            out = r.stdout + r.stderr; code = r.returncode
        except subprocess.TimeoutExpired: out = ''; code = 'timeout'
        fails = sorted(set(re.sub(r' \[[\d.]+m?s\]', '', l).strip() for l in out.splitlines() if l.startswith('(fail)')))
        cnt = ' '.join(l.strip() for l in out.splitlines() if re.match(r'^ *\d+ (pass|fail|skip)$', l))
        print(f"M|{variant}|타입 {'통과' if t.returncode == 0 else '멈춤'}|테스트 {'통과' if code == 0 else '실패'}|{name}|{cnt}", flush=True)
        for l in t.stdout.splitlines()[:4]:
            if 'error' in l: print('M|    TS ' + l)
        for l in fails[:5]: print('M|    ' + l[:170])
    for f, s in orig.items(): write(f, s)
