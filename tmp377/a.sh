echo "== fixed"; bash tmp377/mut.sh 20
W='!shownLoaderIds.has(loaderId)'
echo "== no wait"; bash tmp377/mut.sh 20 "$W" false
echo "== any shown"; bash tmp377/mut.sh 20 "$W" '!shownLoaderIds.size'
echo "== child frames"; bash tmp377/mut.sh 5 ' && !params.frame.parentId' ''
