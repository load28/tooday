#!/usr/bin/env bash
cd "$(dirname "$0")"
cp /dev/null /tmp/r
compare() { echo "## [$1] 값"; bun --no-install values.ts | cut -c1-200; echo "## [$1] 타입"; ../../../node_modules/.bin/tsc -p . | cut -c1-200 | tee /tmp/t; echo "## [$1] 타입 오류 $(grep -c 'error TS' /tmp/t)"; }
compare 최종
control() { sed -i "$2" old/task.ts; git diff --quiet old/task.ts && echo "## 안 바뀜 $1"; compare "$1"; git checkout -q old/task.ts; }
control "제목 상한 200→201" 's/TASK_TITLE_MAX_LENGTH = 200/TASK_TITLE_MAX_LENGTH = 201/'
control "기간 검사 >= → >" 's/return days >= 0/return days > 0/'
control "deleted 선택으로" 's/  deleted: v.boolean(),/  deleted: v.optional(v.boolean()),/'
exit 0
