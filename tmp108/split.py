import re,sys
P='apps/web/src/entities/task/'
src=open(P+'server-cache.test.ts').read().split('\n')
top=[]  # (start,end,text) of top-level blocks after line 121
def blocks(lines,indent,a,b):
    out=[];i=a;pre=[]
    while i<b:
        l=lines[i]
        if l.strip()=='' : i+=1; continue
        j=i
        while True:
            e=lines[j]
            if e.startswith(indent) and not e.startswith(indent+' ') and re.search(r'[;}]\)?;?$',e) and (j>i or e.rstrip().endswith(';')):
                break
            j+=1
        out.append('\n'.join(lines[i:j+1])); i=j+1
    return out
first=next(i for i,l in enumerate(src) if l.startswith("describe('공용 Task 데이터'"))
tops=blocks(src,'',first,len(src))
common=tops[0].split('\n'); kids=blocks(common,'  ',1,len(common)-1)
def name(b): 
    m=re.search(r"(?:it|describe)(?:\.each[\s\S]*?\]\))?\(\s*['`](.+?)['`],",b) or re.search(r"\]\)\('(.+?)',",b); return m.group(1) if m else b[:60]
RULE=[ # (file, substrings)
('commands',['실패한 낙관적 수정은','연속 액션의 서버 요청','늦은 저장 응답보다','늦게 온 프로젝트 생성 응답이','시간만 바꿀 때','잘못된 일정은']),
('open-collection',['처음 읽기가 실패한 뒤']),
('task-sync',['새 범위의 스냅샷 커서가','첫 스냅샷이 커서를','원본이 모두 끝난 뒤에는 델타','델타의 태스크 삭제','델타의 프로젝트 삭제','받아 둔 업무를 다른 기기가','삭제 표식 후','내가 지운 업무를 삭제 전에','원본이 끝난 뒤 늦게 온','다시 맞추는 도중 세션이','첫 로드 이후 동기화 실패를','동기화 실패가 이어지면','동기화가 성공하면 다음','SSE 신호로 동기화가','원본이 모두 정리된 뒤 다시 붙으면','만료한 주간 전용','만료한 범위의 업무는']),
]
def dest(b):
    n=name(b)
    for f,subs in RULE:
        if any(s in n for s in subs): return f
    return 'server-cache'
files={k:[] for k in ['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']}
inner={}
for k in kids: inner.setdefault(dest(k),[]).append(k)
wrap={'server-cache':'공용 Task 데이터','task-sync':'델타와 스냅샷을 원본에 넣는다','commands':'업무 액션과 서버의 변경'}
for f,t in wrap.items(): files[f].append("describe('%s', () => {\n%s\n});"%(t,'\n\n'.join(inner[f])))
files['open-collection'].append('\n'.join(l[2:] if l.startswith('  ') else l for l in inner['open-collection'][0].split('\n')))
TOP=[('project-load',['프로젝트는 받는 중인 범위에']),('commands',['답이 오지 않는 저장은']),('task-sync',['원본에는 서버가 지금']),('task-sync-cursor',['델타 이어받기','읽기는 서로 기다리지','동기화 커서 만료']),('aggregates',['집계'])]
for b in tops[1:]:
    n=name(b); f=next(f for f,s in TOP if any(x in n for x in s)); files[f].append(b)
head='\n'.join(src[:first])
fixture_part=head[head.index('const task: Task'):]
aft=fixture_part.index('afterEach(async'); 
FIX=fixture_part[:aft].rstrip()+'\n'
FIX=re.sub(r'^(const (?:task|project|week|seed)\b|function (?:deferred|server|pageOneSeqAtATime|make)\b|async function closeSources\b)',r'export \1',FIX,flags=re.M)
FIX=re.sub(r'\n(export (?:async )?function)',r'\n\n\1',FIX); 
FIX+='\n'+fixture_part[aft:].rstrip()+'\n'
IMPORTS=[('type','node:util',['inspect'],0),]
MODS=[("node:util",[('inspect',0)]),("@tanstack/react-db",[('createLiveQueryCollection',0)]),("@tanstack/react-query",[('focusManager',0),('onlineManager',0),('QueryObserver',0)]),
("@tooday/shared",[('Project',1),('ProjectSummary',1),('SYNC_CHANGES_LIMIT_MAX',0),('SyncChangesResponse',1),('Task',1),('TaskChange',1),('TaskRangeResponse',1),('TaskScope',1)]),
("vitest",[('afterEach',0),('describe',0),('expect',0),('it',0),('vi',0)]),
("@/entities/task/insights.fixture",[('EMPTY_INSIGHTS',0)]),
("@/entities/task/ports",[('SyncCursorExpiredError',0),('TaskTransport',1)]),
("@/entities/task/queries",[('taskQuery',0)]),("@/entities/task/scope",[('matchesScope',0)]),
("@/entities/task/server-cache",[('createTaskServerCache',0),('TaskHydration',1),('TaskServerCache',1)]),
("@/entities/task/server-cache.fixture",[(n,0) for n in ['closeSources','deferred','make','pageOneSeqAtATime','project','seed','server','task','week']])]
def imports(body,skip=()):
    code=re.sub(r"'(?:[^'\\\n]|\\.)*'","''",body); out=[]
    for mod,names in MODS:
        if mod in skip: continue
        used=[(n,t) for n,t in names if re.search(r'(?<![\w.$])'+n+r'(?![\w$])'+('' if n not in('task','project','week','seed','server','make') else r'(?!\s*:)'),code) or (n in('task','project','week','seed') and re.search(r'\.\.\.'+n+r'\b',code)) or (n in('task','project') and re.search(r'[{,(\[]\s*'+n+r'\s*[,})\]]',code))]
        if not used: continue
        ty=all(t for _,t in used)
        items=[n if (ty or not t) else 'type '+n for n,t in used]
        line=f"import {'type ' if ty else ''}{{ {', '.join(items)} }} from '{mod}';"
        if len(line)>130: line=f"import {'type ' if ty else ''}{{\n  "+',\n  '.join(items)+f",\n}} from '{mod}';"
        out.append(line)
    return '\n'.join(out)
open(P+'server-cache.fixture.ts','w').write(imports(FIX,("@/entities/task/server-cache.fixture",))+'\n\n'+FIX)
for f,bs in files.items():
    body='\n\n'.join(bs)+'\n'
    open(P+f+'.test.ts','w').write(imports(body)+'\n\n'+body)
    print(f,len(open(P+f+'.test.ts').read().split('\n'))-1,len(re.findall(r'^\s+it(\.each)?\b|^it\b',body,re.M)))
# 확인: 옮긴 줄의 모음이 같은가
def norm(t): return sorted(l.strip() for l in t.split('\n') if l.strip() and not re.match(r"^\s*(import|type \w+,|\w+,$|\} from)",l))
old=norm('\n'.join(src[first:])); new=norm('\n'.join(re.split(r"\n\n(?=describe|it\()",open(P+f+'.test.ts').read(),maxsplit=1)[1] for f in files))
from collections import Counter
print('빠진 줄',list((Counter(old)-Counter(new)).elements())[:8],'더해진 줄',list((Counter(new)-Counter(old)).elements())[:8])
