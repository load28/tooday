#!/usr/bin/env bash
git apply tmp97/T288.diff || exit 1
cp tmp97/hold.test.ts.txt apps/bff/src/hold.test.ts; cd apps/bff && bun test src/hold.test.ts 2>&1 | grep -E "RESULT|\(fail\)|rror"
exit 0
