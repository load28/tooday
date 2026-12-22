set -u
step="$(mktemp)"
bun -e 'console.log(Bun.YAML.parse(await Bun.file(".github/workflows/secrets.yml").text()).jobs.secrets.steps.find((s) => s.name === "Scan commit and tag objects for secrets").run)' > "$step"
cat "$step"; git --version; gitleaks version; ulimit -n
run() { bash --noprofile --norc -eo pipefail "$step"; echo "exit $?"; }
for range in "$GITHUB_SHA" --all; do
  echo "=== real history $range: $(git rev-list --objects --filter=tree:0 --no-object-names "$range" | wc -l) objects"
  time SCAN_RANGE="$range" run
done
echo "=== every object counted as commit/tag"; git rev-list --objects --filter=tree:0 --no-object-names --all | git cat-file --batch-check='%(objecttype)' | sort | uniq -c
for n in 40 20 14 12 10; do echo "=== file handles $n"; (ulimit -n $n; SCAN_RANGE=--all run 2>&1 | tail -4); done
echo "=== gitleaks alone, 12 handles"
d="$(mktemp -d)"; for o in $(git rev-list --all); do git cat-file -p "$o" > "$d/$o"; done; cat "$d"/* | wc -c
for i in 1 2 3; do (ulimit -n 12; cd "$d"; gitleaks dir . --redact --no-banner 2>&1 | tail -3; echo "exit ${PIPESTATUS[0]}"); done
echo "=== NUL in the message, tag on a file"
new="$(mktemp -d)"; cd "$new"; git init -q -b main; git config user.name t; git config user.email t@example.com
git commit -q --allow-empty -m a; echo plain > f; git add f; git commit -q -m b
printf 'tree %s\nauthor t <t@example.com> 1 +0000\ncommitter t <t@example.com> 1 +0000\n\nx\0ghp_%s\n' "$(git write-tree)" "$(openssl rand -hex 18)" > raw
git update-ref refs/heads/nul "$(git hash-object -t commit -w --literally raw)"; SCAN_RANGE=nul run
git tag file HEAD:f; echo "tag on a file"; SCAN_RANGE=--all run | tail -4
