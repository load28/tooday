#!/usr/bin/env bash
set -uo pipefail
sw_vers | tr '\n' ' '; echo START
swiftc tmprev/mac.swift -o tmprev/keys 2>&1 | grep error
node tmprev/run.mjs "mac_$1"
