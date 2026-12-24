#!/usr/bin/env bash
export R=repos/load28/tooday/actions; sha=$(git rev-parse ${1:-HEAD})
id=$(gh api "$R/runs?head_sha=$sha&per_page=20" -q '.workflow_runs[]|select(.name=="tmp325")|.id' | head -1); echo "run $id"
gh api "$R/runs/$id/jobs?per_page=50" -q '.jobs[]|"\(.id):\(.name):\(.status):\(.conclusion)"' | while IFS=: read -r j n s c; do echo "=== $n $s $c"; [ $s = completed ] && gh api $R/jobs/$j/logs 2>/dev/null | sed -n '/tmp325\/run.sh/,$p' | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | sed '/^Post job cleanup/,$d' | grep -vE '##\[|shell: |^env:|^ *(PG_TEST|REDIS_TEST)_URL'; done
