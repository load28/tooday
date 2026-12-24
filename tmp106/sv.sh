#!/usr/bin/env bash
# sv.sh <name>: apps 변경을 diff로 저장하고 되돌림
cd /home/user/tooday; n=$(git ls-files -o --exclude-standard apps docs packages scripts .dependency-cruiser.cjs); [ -n "$n" ] && git add -N $n; git diff -- apps docs packages scripts .dependency-cruiser.cjs > tmp106/$1.diff; git reset -q; for f in $n; do rm "$f"; done; git checkout -q -- apps docs packages scripts .dependency-cruiser.cjs; git status --short | head -5; wc -l tmp106/$1.diff
