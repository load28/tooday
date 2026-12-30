f=scripts/chrome.ts; cp $f /tmp/new.ts; n=$1; a=$2; b=$3
[ -n "$a" ] && python3 - "$a" "$b" <<'P'
import sys
a,b=sys.argv[1:]; f='scripts/chrome.ts'; s=open(f).read(); assert s.count(a)==1,a; open(f,'w').write(s.replace(a,b))
P
for i in $(seq $n); do bun test ./scripts/chrome.test.ts 2>&1 | grep -aE "\((pass|fail)\)" | sed 's/ \[.*//' | sort -u; done | sort | uniq -c
cp /tmp/new.ts $f
