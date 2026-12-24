#!/usr/bin/env bash
b() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -30 /tmp/b; cd .output
js=$(find public -name '*.js')
echo "@@ $1 브라우저 js $(echo "$js" | wc -l)개 $(cat $js | wc -c)바이트 gzip $(for f in $js; do gzip -9c $f | wc -c; done | paste -sd+ | bc)"
for s in x-amzn-trace-id x-forwarded-for getRequestHeader 'refresh unavailable' 'refresh throttled' refreshKey; do echo "@@ $1 '$s' 브라우저 $(grep -rlF "$s" public --include=*.js | wc -l) 서버 $(grep -rlF "$s" server --include=*.mjs | wc -l)"; done
find public -name '*.js' -printf '%s\n' | sort -n > /tmp/$1.sizes); }
b new; bash tmp344/old.sh; b old; echo '@@ 크기가 다른 파일'; diff /tmp/old.sizes /tmp/new.sizes | sed 's/^/@@ /'
