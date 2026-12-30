#!/usr/bin/env bash
set -uo pipefail
export PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
P=apps/web/src/shared/ui/press-button.tsx
case $1 in
fmt) biome check --write --diagnostic-level=error apps packages scripts .dependency-cruiser.cjs 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error|✔"; git diff ;;
web) (cd apps/web && timeout 500 vitest run 2>&1 | grep -E 'Tests|FAIL|Error:|❯ src' | sort | uniq | head -40) ;;
press) (cd apps/web; for i in $(seq 8); do vitest run src/shared/ui/press-button 2>&1 | grep -E 'Tests|FAIL|Error:|Duration|Expected|Received|warn|act\(' | sort | uniq | head -20; done) ;;
deps) timeout 600 bun test ./scripts/lint-deps.test.ts 2>&1 | grep -E 'fail|pass|Expected|Received|^\+|^-' | grep -v '(pass)' | head -30 ;;
guard) for v in tag whole; do git checkout -q $P; if [ $v = tag ]; then sed -i "s#'framer-motion/dom'#'framer-motion'#; s#import { animate,#import { animate, motion,#; s#<button#<motion.button#; s#{...props}#{...(props as object)}#" $P; else printf "import { motion } from 'framer-motion';\nexport const PressButton = motion.button;\n" > $P; fi; echo "## $v"; bun run lint:deps 2>&1 | grep -aE "error|violations|✔" | head; done ;;
mut) timeout 1000 python3 tmp381/mut.py $2 ${3:-0/1} ;;
esac
exit 0
