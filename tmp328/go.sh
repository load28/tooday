#!/usr/bin/env bash
cd /home/user/tooday; m=$1; shift; python3 tmp328/gen.py "$@"; git add tmp328 .github/workflows/tmp328.yml
export GIT_AUTHOR_NAME=load28 GIT_AUTHOR_EMAIL=tjalsdud89@naver.com GIT_COMMITTER_NAME=load28 GIT_COMMITTER_EMAIL=tjalsdud89@naver.com
LEFTHOOK=0 git commit -qm "chore: tmp328 $m"; git push -q -u origin HEAD 2>&1 | tail -2; git rev-parse --short HEAD
