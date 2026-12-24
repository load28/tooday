#!/usr/bin/env bash
export R=repos/load28/tooday/actions
sha=$1; tries=${2:-30}; shift 2; only=${1:-.}
for i in $(seq $tries); do id=$(gh api "$R/runs?branch=claude/project-thread-w07o1l&per_page=20" -q ".workflow_runs[]|select(.name==\"tmp327\" and (.head_sha|startswith(\"$sha\")))|.id" | head -1); [ -n "$id" ] && st=$(gh api $R/runs/$id -q .status) && [ "$st" = completed ] && break; sleep 15; done
echo "run $id $st"
gh api "$R/runs/$id/jobs?per_page=50" -q '.jobs[]|"\(.id):\(.name):\(.status):\(.conclusion)"' | grep -E "$only" | while IFS=: read -r j n s c; do echo "=== $n $s $c"; [ $s = completed ] && gh api $R/jobs/$j/logs 2>/dev/null | sed -n '/tmp327\/run.sh/,$p' | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | grep -vE 'shell: /|^\s*(PG_TEST|REDIS_TEST)|##\[(end)?group|^env:|Post job|Cleaning up|/usr/bin/git|Temporarily|safe.directory|dbus|##.warning|^git version|extraheader|https://github.com/.ext' | head -120; done
