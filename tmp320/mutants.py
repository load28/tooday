import subprocess,sys,os,shutil,re
from concurrent.futures import ThreadPoolExecutor
P='apps/bff/src/platform/'; M=P+'sync-broker.ts'; B=P+'redis-sync-broker.ts'; S=P+'redis/subscription.ts'; G=P+'sync-message.ts'
ns={}; src=open(sys.argv[1]).read(); exec(src,ns); base=ns['MUTANTS']
swap=[("safeCall(","this.deliver(")]
def fix(t):
    for a,b in swap: t=t.replace(a,b)
    return t
MUT=[(n,f,fix(o),fix(w)) for n,f,o,w in base]
# 새 코드에 맞춘 것
MUT=[('고치지 않음',M,'export class','export class')]+MUT+[
('변경 신호를 산 집합으로 돎',M,"[...(this.listeners.get(userId) ?? [])]","(this.listeners.get(userId) ?? [])"),
('던진 까닭을 안 남김',M,"      this.warnThrottled('sync_broker_listener_failed', { message: errorMessage(error) });\n",""),
('던진 까닭을 매번 남김',M,"this.warnThrottled = createThrottledWarn({ logger });","this.warnThrottled = (event, fields) => logger.warn(event, fields);"),
('Redis 브로커가 로거를 안 넘김',B,"new InMemorySyncBroker({ logger: deps.logger })","new InMemorySyncBroker({ logger: { warn: () => {} } })"),
('인메모리 묶음이 로거를 안 넘김',B,"new InMemorySyncBroker({ logger }), backend","new InMemorySyncBroker({ logger: { warn: () => {} } }), backend"),
('리스너 경고를 구독 실패로 적음',M,"this.warnThrottled('sync_broker_listener_failed'","this.warnThrottled('sync_broker_subscribe_failed' as never"),
('미룬 신호를 사용자마다 하나만',M,"[...set].map(","[...set].slice(0, 1).map("),
('비우기의 동기 예외를 안 막음',S,"        try {\n          await answered('unsubscribe', client.unsubscribe(channel));\n        } catch {\n          // 이미 구독이 풀린 연결\n        }","        await answered('unsubscribe', client.unsubscribe(channel));"),
('닫을 때 UNSUBSCRIBE 실패를 안 막음',S,"      try {\n        await answered('unsubscribe', this.deps.client.unsubscribe(this.deps.channel));\n      } catch {\n        // 이미 끊긴 연결 — 닫기만 한다\n      }","      await answered('unsubscribe', this.deps.client.unsubscribe(this.deps.channel));"),
('끊긴 연결을 안 붙임',S,"      if (!client.connected) await answered('connect', client.connect());\n",""),
('닫아도 연결이 남음',S,"    this.deps.client.close();\n",""),
('닫아도 점검 타이머가 남음',S,"    if (this.timer) clearInterval(this.timer);\n",""),
('닫은 뒤 다시 걺',S,"    if (this.closed) return Promise.resolve();\n",""),
('다시 거는 동안에도 구독된 것으로 봄',S,"    this.subscribed = false;\n    try","    try"),
('닫은 뒤에도 구독된 것으로 남음',S,"    this.subscribed = false;\n    this.deps.client","    this.deps.client"),
('기동 전에 기동 끝으로 봄',S,"    await this.resubscribe();\n    this.startupDone = true;","    this.startupDone = true;\n    await this.resubscribe();"),
('기동이 첫 구독을 안 기다림',S,"    await this.resubscribe();\n","    void this.resubscribe();\n"),
('점검 연결 이름을 바꿈',B,"'sync-subscribe'","'sync'"),
('재구독 로그에 채널을 뺌',B,"logger.info('sync_broker_resubscribed', { channel: this.channel })","logger.info('sync_broker_resubscribed')"),
('응답 상한 6초',S,"RESPONSE_TIMEOUT_MS = 5_000","RESPONSE_TIMEOUT_MS = 6_000"),
('흩는 시간 4초',B,"SIGNAL_SPREAD_MS = 5_000","SIGNAL_SPREAD_MS = 4_000"),
('점검 주기 기본 6초',B,"CHECK_INTERVAL_MS = 5_000","CHECK_INTERVAL_MS = 6_000"),
('메시지 길이 상한 없음',G,"typeof raw !== 'string' || raw.length > MAX_MESSAGE_LENGTH","typeof raw !== 'string'"),
('id 길이 상한 없음',G,", v.maxLength(64)",""),
('비우기를 기다린 뒤 다시 걺',S,"          await answered('unsubscribe', client.unsubscribe(channel));\n        } catch {","          await answered('unsubscribe', client.unsubscribe(channel));\n        } catch {\n          await null;"),
('메시지 버전 안 봄',G,"v: v.literal(1)","v: v.picklist([1, 2])"),
]
import queue
ports=queue.Queue()
for u in os.environ['REDIS_URLS'].split(): ports.put(u)
base_dir=os.path.abspath(sys.argv[2]); tests=sys.argv[3].split(); jobs=int(sys.argv[4])
def run(a):
    i,(n,f,o,w)=a; d=f'{base_dir}-m{i}'; shutil.rmtree(d,ignore_errors=True); os.makedirs(d); shutil.copytree(f'{base_dir}/apps/bff',f'{d}/apps/bff',symlinks=True); [os.symlink(f'{base_dir}/{x}',f'{d}/{x}') for x in ('node_modules','packages','package.json','tsconfig.base.json') if os.path.exists(f'{base_dir}/{x}')]
    p=f'{d}/{f}'; s=open(p).read()
    if s.count(o)<1: shutil.rmtree(d); return f'## [mut] 못 찾음: {n}'
    open(p,'w').write(s.replace(o,w,1))
    url=ports.get()
    try:
        r=subprocess.run(['bun','--no-install','test',*tests],cwd=f'{d}/apps/bff',capture_output=True,text=True,timeout=170,env={**os.environ,'NO_COLOR':'1','REDIS_TEST_URL':url}); out=r.stdout+r.stderr; bad=sorted(set(re.findall(r'\(fail\) (.*)',out))); res=('잡음' if r.returncode else '살아남음')+f': {n} | {len(bad)} | '+' // '.join(b[:90] for b in bad[:2])
    except subprocess.TimeoutExpired: res=f'잡음(안 끝남): {n}'
    finally: ports.put(url)
    shutil.rmtree(d,ignore_errors=True); return '## [mut] '+res
with ThreadPoolExecutor(jobs) as ex:
    for r in ex.map(run,enumerate(MUT)): print(r,flush=True)
