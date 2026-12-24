#!/usr/bin/env bash
# res.sh <sha> <줄> <대기 횟수>
cd /home/user/tooday; export R=repos/load28/tooday/actions N=${2:-120}
for i in $(seq ${3:-5}); do id=$(gh api "$R/runs?branch=claude/project-thread-vciv9g&per_page=20" -q ".workflow_runs[]|select(.name==\"tmp358\" and (.head_sha|startswith(\"$1\")))|.id" | head -1); [ -n "$id" ] && st=$(gh api $R/runs/$id -q .status) && [ "$st" = completed ] && break; sleep 8; done
echo "run $id $st"; d=$(mktemp -d)
one() { IFS=: read -r j n s c <<< "$1"; { echo "=== $n $s $c"; [ $s = completed ] && gh api $R/jobs/$j/logs 2>/dev/null | sed -n '/tmp358\/run.sh/,$p' | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | sed '/^Print service container logs/,$d' | grep -vE 'shell: /|^\s*(PG_TEST|REDIS_TEST)|##\[(end)?group|^env:|Post job|Cleaning up|/usr/bin/git|Temporarily|safe.directory|dbus|##.warning|^git version|UTC \[|initdb|^ *(selecting|creating|copying|running|performing|syncing|fixing|Success|The |This |Data page|You can|done|server st|waiting for|CREATE|PostgreSQL init|pg_ctl)|QueryCollection|extraheader|https://github.com/.ext' | head -$N; } > $2/$n; }
export -f one
gh api "$R/runs/$id/jobs?per_page=50" -q '.jobs[]|"\(.id):\(.name):\(.status):\(.conclusion)"' | xargs -P 8 -I{} bash -c 'one "$1" "$2"' _ {} $d; for f in $d/*; do grep -vE "^\(pass\)" $f; done; rm -r $d
