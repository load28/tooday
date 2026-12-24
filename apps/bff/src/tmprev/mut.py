import subprocess,sys,os,shutil,re
from concurrent.futures import ThreadPoolExecutor
from queue import Queue
ROOT=sys.argv[1]; URLS=sys.argv[2].split(); SIM=len(sys.argv)>3
P='apps/bff/src/platform/'; M=P+'sync-broker.ts'; B=P+'redis-sync-broker.ts'; S=P+'redis/subscription.ts'; G=P+'sync-message.ts'
U="""        try {
          await answered('unsubscribe', client.unsubscribe(channel));
        } catch {
          // 이미 구독이 풀린 연결
        }"""
L=[
('기준',M,'export class','export class'),
('S1 비우기를 async 함수로 묶음',S,U,"        await (async () => { await 0; try { await answered('unsubscribe', client.unsubscribe(channel)); } catch {} })();"),
('S2 비우기를 async 함수로(await만)',S,U,"        await (async () => { try { await answered('unsubscribe', client.unsubscribe(channel)); } catch {} })();"),
('S3 비우기를 connect 앞으로',S,"      if (!client.connected) await answered('connect', client.connect());","      if (this.startupDone) { try { await answered('unsubscribe', client.unsubscribe(channel)); } catch {} }\n      if (!client.connected) await answered('connect', client.connect());"),
('S4 등록 가리기 없음',S,"if (registration === this.registration) onMessage(raw);","onMessage(raw);"),
('S5 등록 번호를 SUBSCRIBE 답 뒤에 올림',S,"      this.registration += 1;\n      const registration = this.registration;","      const registration = this.registration + 1;"),
('S6 subscribed=false 안 함',S,"    this.subscribed = false;\n    try {","    try {"),
('S7 닫힌 뒤 답을 구독으로 봄',S,"      if (this.closed) return;\n",""),
('S8 resubscribe의 closed 확인 없음',S,"    if (this.closed) return Promise.resolve();\n",""),
('S9 겹친 다시 걸기 합치지 않음',S,"this.resubscribing ??= this","this.resubscribing = this"),
('S10 finally에서 안 비움',S,"      this.resubscribing = null;\n","" ),
('S11 atStartup 뒤집힘',S,"atStartup: !this.startupDone","atStartup: this.startupDone"),
('S12 startupDone을 첫 구독 전에',S,"    await this.resubscribe();\n    this.startupDone = true;","    this.startupDone = true;\n    await this.resubscribe();"),
('S13 startupDone을 성공했을 때만',S,"    this.startupDone = true;","    this.startupDone = this.subscribed;"),
('S14 live가 연결을 안 봄',S,"return this.subscribed && this.deps.client.connected;","return this.subscribed;"),
('S15 live가 구독을 안 봄',S,"return this.subscribed && this.deps.client.connected;","return this.deps.client.connected;"),
('S16 onConnect 안 이음',S,"      onConnect: () => void this.resubscribe(),\n",""),
('S17 onConnect가 check',S,"onConnect: () => void this.resubscribe()","onConnect: () => void this.check()"),
('S18 점검 타이머 없음',S,"    this.timer = setInterval(() => void this.check(), checkIntervalMs);\n    this.timer.unref?.();\n",""),
('S19 닫을 때 타이머 안 멈춤',S,"    if (this.timer) clearInterval(this.timer);\n",""),
('S20 닫을 때 heartbeat 안 멈춤',S,"    this.heartbeat?.stop();\n",""),
('S21 닫을 때 언제나 UNSUBSCRIBE',S,"    if (this.live) {","    if (true) {"),
('S22 닫을 때 UNSUBSCRIBE 안 함',S,"    if (this.live) {","    if (false) {"),
('S23 닫을 때 클라이언트 안 닫음',S,"    this.deps.client.close();\n",""),
('S24 UNSUBSCRIBE 상한 없음(닫기)',S,"await answered('unsubscribe', this.deps.client.unsubscribe(this.deps.channel));","await this.deps.client.unsubscribe(this.deps.channel);"),
('S25 SUBSCRIBE 상한 없음',S,"await answered('subscribe', client.subscribe(channel, listen));","await client.subscribe(channel, listen);"),
('S26 connect 상한 없음',S,"await answered('connect', client.connect());","await client.connect();"),
('S27 비우기 상한 없음',S,"answered('unsubscribe', client.unsubscribe(channel))","client.unsubscribe(channel)"),
('S28 상한 4초',S,"RESPONSE_TIMEOUT_MS = 5_000","RESPONSE_TIMEOUT_MS = 4_000"),
('S29 onFailed 안 부름',S,"      onFailed(error);\n",""),
('S30 heartbeat 이름 다름',B,"connectionName: 'sync-subscribe'","connectionName: 'sync'"),
('S31 timer unref 없음',S,"    this.timer.unref?.();\n",""),
('S32 heartbeat 주기 안 넘김',S,"      intervalMs: checkIntervalMs,\n",""),
('S33 closed를 비우기 뒤에',S,"    this.closed = true;\n    if (this.timer)","    queueMicrotask(() => { this.closed = true; });\n    if (this.timer)"),
('B1 기동 때도 resubscribed 로그',B,"if (!atStartup) deps","deps"),
('B2 기동 때는 따라잡기 안 함',B,"        this.catchUpLocal();\n","        if (!atStartup) this.catchUpLocal();\n"),
('B3 앞선 신호 안 버림',B,"  private catchUpLocal(): void {\n    this.cancelPendingSignals();","  private catchUpLocal(): void {"),
('B4 닫을 때 신호 안 버림',B,"    this.cancelPendingSignals();\n    return this.subscription.close();","    return this.subscription.close();"),
('B5 흩지 않음',B,"Math.floor(Math.random() * this.signalSpreadMs)","0"),
('B6 자기 메시지도 받음',B,"if (!message || message.origin === this.instanceId) return;","if (!message) return;"),
('B7 받은 메시지를 다시 발행',B,"this.local.notify(message.userId);\n    else this.local.publish","this.notify(message.userId);\n    else this.publish"),
('B8 받은 폐기를 다시 발행',B,"else this.local.publishSessionsRevoked(message.userId)","else this.publishSessionsRevoked(message.userId)"),
('B9 로컬 전달을 발행 뒤에',B,"    this.local.publishSessionsRevoked(userId);\n    this.publish('revoked', userId);","    this.publish('revoked', userId);\n    queueMicrotask(() => this.local.publishSessionsRevoked(userId));"),
('B10 notify 로컬 전달 없음',B,"    this.local.notify(userId);\n    this.publish","    this.publish"),
('B11 발행 채널 고정',B,"publish(this.channel, JSON","publish('sync2', JSON"),
('B12 발행 실패 안 막음',B,""".catch((error: unknown) => {
      this.logError('sync_broker_publish_failed', error);
    })""",""),
('B13 구독 채널 고정',B,"      channel: this.channel,\n      connectionName","      channel: SYNC_CHANNEL,\n      connectionName"),
('B14 onSessionsRevoked 해제 없음',B,"return this.local.onSessionsRevoked(listener);","this.local.onSessionsRevoked(listener); return () => {};"),
('B15 발행 연결 안 닫음',B,"        publisher.close();\n",""),
('B16 주기 옵션 무시',B,"deps.resubscribeCheckIntervalMs ?? ",""),
('B17 흩기 기본 1초',B,"RESUBSCRIBE_SIGNAL_SPREAD_MS = 5_000","RESUBSCRIBE_SIGNAL_SPREAD_MS = 1_000"),
('B18 로그 묶음을 이름 하나로',B,"this.warnThrottled(event, { message","this.warnThrottled('sync_broker_publish_failed', { message"),
('B19 pendingSignals에서 안 지움',B,"        this.pendingSignals.delete(timer);\n",""),
('B20 무제한 재시도 없음',B,", { maxRetries: UNLIMITED_REDIS_RETRIES }",""),
('M1 두 번 해제가 새 구독을 지움',M," && this.listeners.get(userId) === set",""),
('M2 빈 집합 안 지움',M,"      if (set.size === 0 && this.listeners.get(userId) === set) this.listeners.delete(userId);\n",""),
('M3 미룬 신호가 떠남을 안 봄',M,"if (this.listeners.get(userId)?.has(listener)) this.deliver","this.deliver"),
('M4 폐기를 산 집합으로 돎',M,"[...this.revokedListeners]","this.revokedListeners"),
('M5 신호를 산 집합으로 돎',M,"[...(this.listeners.get(userId) ?? [])]","(this.listeners.get(userId) ?? [])"),
('M6 deliver가 다시 던짐',M,"this.warnThrottled('sync_broker_listener_failed', { message: errorMessage(error) });","this.warnThrottled('sync_broker_listener_failed', { message: errorMessage(error) }); throw error;"),
('M7 notify만 안 막음',M,"?? [])]) this.deliver(listener);","?? [])]) listener();"),
('M8 폐기만 안 막음',M,"this.deliver(() => listener(userId))","listener(userId)"),
('M9 미룬 신호만 안 막음',M,"?.has(listener)) this.deliver(listener)","?.has(listener)) listener()"),
('M10 조절 없는 경고',M,"createThrottledWarn({ logger })","((e, f) => logger.warn(e, f))"),
('M11 경고에 사용자 넣음',M,"{ message: errorMessage(error) }","{ message: errorMessage(error), users: this.listeners.size }"),
('G1 길이 상한 없음',G," || raw.length > MAX_MESSAGE_LENGTH",""),
('G2 상한 256',G,"MAX_MESSAGE_LENGTH = 512","MAX_MESSAGE_LENGTH = 100"),
('G3 v 안 봄',G,"  v: v.literal(1),\n",""),
('G4 id 상한 없음',G,", v.maxLength(64)",""),
('G5 JSON 오류 안 막음',G,"    return null;\n  }\n  const","    throw new Error('x');\n  }\n  const"),
]
slots=Queue()
for i,u in enumerate(URLS):
    d=f'/tmp/mut{i}'; shutil.rmtree(d,ignore_errors=True); subprocess.run(['cp','-a',ROOT,d],check=True); slots.put((d,u))
T='src/platform/redis-sync-broker.test.ts src/platform/sync-broker.test.ts src/platform/sync-message.test.ts src/multi-instance.test.ts'.split()
if os.environ.get('NOMI'): T=T[:-1]
def go(m):
    n,f,o,w=m; d,u=slots.get(); p=f'{d}/{f}'; src=open(p).read()
    try:
        if src.count(o)<1: return n,'적용 안 됨',''
        open(p,'w').write(src.replace(o,w,1))
        env=dict(os.environ,REDIS_TEST_URL=u,NO_COLOR='1'); out=[]
        try:
            r=subprocess.run(['bun','--no-install','test',*T],cwd=d+'/apps/bff',env=env,capture_output=True,text=True,timeout=170); t=r.stdout+r.stderr
            fails=re.findall(r'\(fail\) (.*)',t); res=('잡음' if r.returncode else '살아남음'); out=fails[:2] or ([t[-300:]] if r.returncode else [])
        except subprocess.TimeoutExpired: res='잡음(시간 초과)'
        if SIM and res=='살아남음':
            r=subprocess.run(['bun','--no-install','test','src/tmprev/cmp.test.ts'],cwd=d+'/apps/bff',env=dict(env,N='600'),capture_output=True,text=True); out=re.findall(r'다름 \d+',r.stdout+r.stderr)
        return n,res,' | '.join(out)[:230]
    finally: open(p,'w').write(src); slots.put((d,u))
with ThreadPoolExecutor(len(URLS)) as ex: R=list(ex.map(go,[m for m in L if m[0]=='기준' or m[0].split()[0] in os.environ.get('ONLY','').split()]))
for r in R: print('##',*r)
print('## 합계',len(R)-1,'잡음',sum('잡음' in r[1] for r in R),'살아남음',[r[0] for r in R if r[1]=='살아남음'])
