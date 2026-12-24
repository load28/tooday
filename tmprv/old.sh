#!/usr/bin/env bash
set -euo pipefail
git fetch -q --depth=1 origin 91dc6cff913600014a88e7f197042bca306185cb
git rm -rqf --cached apps/web/src/app && rm -rf apps/web/src/app
git checkout -q 91dc6cff913600014a88e7f197042bca306185cb -- apps/web/src/app .dependency-cruiser.cjs
