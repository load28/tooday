#!/usr/bin/env bash
cd /home/user/tooday; R=repos/load28/tooday/actions; h=$(git rev-parse HEAD)
for i in $(seq ${2:-60}); do id=$(gh api "$R/runs?branch=claude/project-thread-ahrm9w&per_page=20" -q ".workflow_runs[]|select(.name==\"tmp313\" and .head_sha==\"$h\")|.id" | head -1); [ -n "$id" ] && st=$(gh api $R/runs/$id -q .status) && [ "$st" = completed ] && break; sleep 9; done
echo "run $id $st"
gh api "$R/runs/$id/jobs?per_page=50" -q '.jobs[]|"\(.id) \(.name) \(.status) \(.conclusion)"' | while read j n s c; do echo "=== $n $s $c"; [ $s = completed ] && gh api $R/jobs/$j/logs 2>/dev/null | sed -n '/tmp313\/run.sh/,$p' | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | grep -vE 'shell: /|##\[(end)?group|^env:|Post job|Cleaning up|/usr/bin/git|Temporarily|safe.directory|extraheader|git version|UTC \[' | head -${1:-60}; done
