#!/usr/bin/env bash
cd /home/user/tooday; m=$1; shift
python3 tmp355/gen.py "$@" && git add tmp355 .github/workflows/tmp355.yml && git add -u && git -c user.name=load28 -c user.email="$(git log -1 --format=%ae origin/main)" commit -qm "chore: tmp355 $m" && git push -q -u origin HEAD 2>&1 | tail -2; git rev-parse --short HEAD
