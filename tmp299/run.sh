#!/usr/bin/env bash
set -uo pipefail
psql "$PG_TEST_URL" -qc 'create database live'
export LIVE_DB="${PG_TEST_URL%/*}/live"
bun tmp299/live.ts || tail -20 /tmp/bff.err
echo "--- 변이"
PYTHONPATH=tmp299 python3 tmp299/mutations.py
