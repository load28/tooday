id=$(gh api "repos/load28/tooday/actions/runs?branch=claude/project-thread-tba09v&per_page=60" -q ".workflow_runs[]|select(.name==\"tmp122\" and (.head_sha|startswith(\"$1\")))|.id" | head -1)
j=$(gh api "repos/load28/tooday/actions/runs/$id/jobs?per_page=50" -q ".jobs[]|select(.name==\"$2\")|.id")
gh api repos/load28/tooday/actions/jobs/$j/logs | sed -E 's/^[^ ]+ //; s/\x1b\[[0-9;]*m//g'
