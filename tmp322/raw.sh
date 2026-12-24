#!/usr/bin/env bash
# raw.sh <sha> <waits>
cd /home/user/tooday; R=repos/load28/tooday/actions
for i in $(seq ${2:-60}); do id=$(gh api "$R/runs?branch=claude/project-thread-98dm1v&per_page=20" -q ".workflow_runs[]|select(.name==\"tmp322\" and (.head_sha|startswith(\"$1\")))|.id" | head -1); [ -n "$id" ] && [ "$(gh api $R/runs/$id -q .status)" = completed ] && break; sleep 6; done
echo "run $id"; gh api "$R/runs/$id/jobs?per_page=50" -q '.jobs[]|"\(.id):\(.name):\(.conclusion)"' | while IFS=: read -r j n c; do echo "=== $n $c"; gh api $R/jobs/$j/logs | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | sed -n '/shell: .*bash/,$p' | sed -n '/tmp322\/run.sh/,$p' | sed '/^Print service container logs/,$d;/^Post job cleanup/,$d'; done
