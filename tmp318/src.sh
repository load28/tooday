cd "$(readlink -f apps/web/node_modules/@tanstack/react-db)/../db"; pwd; grep '"version"' package.json
echo SRC-BEGIN; tar cJ --dereference --exclude='*.test.ts' src/collection src/query/live src/types.ts src/query/live-query-collection.ts src/query/subset-dedupe.ts | base64 -w 200; echo SRC-END
