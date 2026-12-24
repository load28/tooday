#!/usr/bin/env bash
cd /home/user/tooday; m=$1; shift; git diff origin/main -- apps > tmp322/mine.diff; python3 tmp322/gen.py "$@"; git add tmp322 .github/workflows/tmp322.yml apps docs; git commit -qm "chore: tmp322 $m (T322)"; git push -q 2>&1 | tail -2; git rev-parse --short HEAD
