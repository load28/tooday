new=scripts/chrome.ts; cp $new /tmp/new.ts; git show b71a5ff:$new > /tmp/old.ts
sed "s/if (!shownLoaderIds.has(loaderId))/if (false)/" /tmp/new.ts > /tmp/nowait.ts
sed "s/^\( *\)if (id !== undefined) waiting/\1if (method === 'Page.frameNavigated' || message.result?.loaderId) console.log(performance.now().toFixed(1), method ?? 'answer', (params?.frame?.loaderId ?? message.result?.loaderId)?.slice(0, 6));\n&/" /tmp/new.ts > /tmp/order.ts
google-chrome --version
sed "s/timeoutMs = 20_000/timeoutMs = 20_000/" /tmp/$1.ts > $new
sed -i "s/if (Date.now() > deadline)/if (Date.now() > deadline || (timeoutMs === 20_000 \&\& String(error).includes('바뀌지') \&\& Date.now() > deadline - 19_300))/" $new
git diff --stat
timeout 100 bun tmp377/probe.ts $2 $1; echo "exit $?"
