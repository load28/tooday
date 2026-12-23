#!/usr/bin/env bash
# res.sh <sha> : wait for run & print logs
cd /home/user/tooday; R=repos/load28/tooday/actions
for i in $(seq ${3:-5}); do id=$(gh api "$R/runs?branch=claude/project-thread-tjee1g&per_page=20" -q ".workflow_runs[]|select(.name==\"tmp102\" and (.head_sha|startswith(\"$1\")))|.id" | head -1); [ -n "$id" ] && st=$(gh api $R/runs/$id -q .status) && [ "$st" = completed ] && break; sleep 10; done
echo "run $id $st"; for l in $(gh api "$R/runs/$id/jobs?per_page=50" -q '.jobs[]|"\(.id):\(.name):\(.conclusion)"'); do echo "=== $l"; gh api $R/jobs/${l%%:*}/logs 2>/dev/null | sed -n '/tmp102\/run.sh/,$p' | sed -E 's/^[^ ]+ //' | grep -vE 'shell: /|^\s*(PG_TEST|REDIS_TEST)|##\[(end)?group|^env:|Post job|Cleaning up|/usr/bin/git|Temporarily|safe.directory|dbus|##.warning|^git version|extraheader|https://github.com/.ext' | head -${2:-120}; done
