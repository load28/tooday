set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
export ADD=$(grep -oP "addProject: '\K[^']+" apps/web/src/shared/i18n/ko.ts)
main() { git fetch -q --depth=1 origin main; git log -1 --format='## main %h' FETCH_HEAD; git rm -rqf --cached apps/web/src; rm -r apps/web/src; git checkout -q FETCH_HEAD -- apps/web/src; }
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -30 /tmp/b); rm -rf /tmp/$1; cp -r apps/web/.output/public/assets /tmp/$1; for f in /tmp/$1/*.js; do echo "$(stat -c%s $f) $(stat -c%s $f.br) $(basename $f)"; done | sort -rn | awk -v n=$1 '{a+=$1;b+=$2} NR<=4{print "##",n,$0} END{print "##",n,"합",a,b,NR}'; }
case $1 in
 types) cp tmp375r/probe.tsx apps/web/src/shared/probe.tsx
  probe() { (cd apps/web; tsc --noEmit > /tmp/t; for l in $(grep -oP 'label="\K[A-Za-z_]+' src/shared/probe.tsx); do n=$(grep -n "label=\"$l\"" src/shared/probe.tsx | cut -d: -f1); echo "## $1 $l: $(grep "probe.tsx($n," /tmp/t | cut -c1-230 | tr '\n' ' ')"; done); }
  probe 지금; sed -i 's/handleChange: (value: string) => void/handleChange(value: string): void/' apps/web/src/shared/form-text-field.tsx; probe 메서드; git checkout -q HEAD -- apps/web/src/shared/form-text-field.tsx
  sed -i 's/\[K in TName\]?:/[K in TName]:/' apps/web/src/shared/form-text-field.tsx; probe 필수키;;
 mut) python3 tmp375r/mut.py ;;
 web) (cd apps/web; tsc --noEmit; echo "## tsc $?"; vitest run > /tmp/v 2>&1; echo "## web $?"; grep -aE 'Tests |Test Files ' /tmp/v | sed 's/^/## /') ;;
 use) build new; bun tmp375r/use.ts /tmp/new.json
  sed -i 's/, messages\[field.name\])/)/; s/, messages, \.\.\.textField/, messages: _messages, ...textField/' apps/web/src/shared/form-text-field.tsx; git diff --stat -- apps; (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1); bun tmp375r/use.ts /tmp/ctl.json > /tmp/ctl.log; tail -2 /tmp/ctl.log
  git checkout -q HEAD -- apps; main; build old; bun tmp375r/use.ts /tmp/old.json
  cat > /tmp/cmp.py <<'P'
import json
n,o,c=[json.load(open(f'/tmp/{x}.json')) for x in('new','old','ctl')]
print('## 상태',len(n),'새=옛',sum(n[k]==o[k] for k in o),'대조군=옛',sum(c.get(k)==o[k] for k in o),'다른 상태',[k for k in o if n[k]!=o[k]])
for k in o:
    for i,(a,b) in enumerate(zip(n[k],o[k])):
        if a!=b: print('## 다름',k,i,[(q,str(a[q])[:300],str(b[q])[:300]) for q in a if a[q]!=b[q]] if isinstance(a,dict) else '')
P
  python3 /tmp/cmp.py
  cat > /tmp/size.py <<'P'
import glob,re,os,difflib
def load(d):
    r={}
    for f in glob.glob(f'/tmp/{d}/*.js'):
        b=os.path.basename(f); r.setdefault(re.sub(r'-[^-]{8}\.js$|-[A-Za-z0-9_-]{8}\.js$','',b),[]).append((b,open(f).read(),os.path.getsize(f+'.br') if os.path.exists(f+'.br') else 0))
    return r
n,o=load('new'),load('old')
print('## 묶음 이름 차이',sorted(set(n)-set(o)),sorted(set(o)-set(n)))
hn={b[:-3] for v in n.values() for b,_,_ in v}|{b[:-3] for v in o.values() for b,_,_ in v}
norm=lambda s:re.sub('|'.join(sorted(map(re.escape,hn),key=len,reverse=True)),lambda m:re.sub(r'-.{8}$','',m[0]),s)
a=max((x for v in n.values() for x in v),key=lambda x:len(x[1])); b=max((x for v in o.values() for x in v),key=lambda x:len(x[1]))
x,y=norm(a[1]),norm(b[1]); print('## 가장 큰 묶음',a[0],a[2],b[0],b[2],'해시를 지우면 길이',len(x),len(y),'같음',x==y)
i=next((i for i,(p,q) in enumerate(zip(x,y)) if p!=q),None)
if i is not None: print('## 처음 다른 곳',x[i-120:i+160].replace('\n',' '),'|||',y[i-120:i+160].replace('\n',' '))
xs,ys=re.split(r'(?<=[;,{}])',x),re.split(r'(?<=[;,{}])',y)
from collections import Counter
d=Counter(xs);d.subtract(Counter(ys)); print('## 조각 차이',[(k[:100],v) for k,v in d.items() if v][:40], sum(1 for v in d.values() if v))
print('## 글자 차이 있는 조각의 순서', 'FormTextField' in x)
P
  python3 /tmp/size.py ;;
esac
exit 0
