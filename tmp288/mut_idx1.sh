#!/usr/bin/env bash
set -uo pipefail
OLD=50aeeb3
show() { echo "=== $1 (exit $2)"; }
PART=idx1 PYTHONPATH=tmp288 python3 tmp288/mutations.py
exit 0
