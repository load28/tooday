# one.sh <run> <job이름> : 끝난 job의 로그
R=repos/load28/tooday/actions; j=$(gh api "$R/runs/$1/jobs?per_page=50" -q ".jobs[]|select(.name==\"$2\")|.id"); gh api $R/jobs/$j/logs | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g' | awk '/run: |^##\[group\]Run bash tmp116/{p=1} p' | sed '/^Print service container logs/,$d;/^Post job/,$d' | grep -vE '^##\[|shell: /|PG_TEST|REDIS_TEST|^env:'
