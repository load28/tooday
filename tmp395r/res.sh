R=repos/load28/tooday/actions; sha=$1
for i in $(seq ${2:-60}); do id=$(gh api "$R/runs?branch=claude/project-thread-jcgmnt&per_page=30" -q ".workflow_runs[]|select(.name==\"tmp395r\" and (.head_sha|startswith(\"$sha\")))|.id" | head -1); [ -n "$id" ] && st=$(gh api $R/runs/$id -q .status) && [ "$st" = completed ] && break; sleep 9; done
echo "run $id $st"
gh api "$R/runs/$id/jobs" -q '.jobs[]|"\(.id) \(.name) \(.conclusion)"' | while read j n c; do echo "=== $n $c"; gh api $R/jobs/$j/logs | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | sed -n '/^##\[group\]Run bash tmp395r/,/^Post job\|^Print service/p' | grep -vE '##\[|shell:|_TEST_URL|^env:|Print service|Post job'; done
