#!/usr/bin/env bash
set -uo pipefail
git --version; gitleaks version || true
repo="$PWD"
run="$(bun -e 'const w = Bun.YAML.parse(await Bun.file(".github/workflows/secrets.yml").text()); console.log(w.jobs.secrets.steps.find((s) => s.name === "Scan for secrets").run)')"
shared="${run/--text --remerge-diff/--text --remerge-diff --no-renames}"
mutant="${run/'"${options[@]}"'/'"$SCAN_RANGE"'}"
[ "$run" != "$shared" ] && [ "$run" != "$mutant" ] || exit 9
exec_step() { SCAN_RANGE="$2" bash --noprofile --norc -eo pipefail -c "$1" 2>&1; echo "exit=$?"; }
brief() { grep -aE '^(File|Fingerprint):|commits scanned|leaks found|부모|exit=|warning|error|fatal|ERR' | sed -E "s/([0-9a-f]{7})[0-9a-f]{33}/\1/g" | sort | uniq -c | awk '{$1=$1};1' | tr '\n' '|'; echo; }
show() { local sha; sha="$(git rev-parse HEAD)"; echo "  HEAD=${sha:0:7} pr:     $(exec_step "$run" "$sha" | brief)"; echo "  no-renames shared: $(exec_step "$shared" "$sha" | brief)"; }
echo "== real history"
for r in "$(git rev-parse HEAD)" --all; do echo "$r"; for s in "$run" "$shared"; do exec_step "$s" "$r" | brief; done; done
secret="ghp_$(python3 -c "print(''.join('0123456789abcdefghijklmnopqrstuvwxyz'[(i*7)%36] for i in range(36)))")"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
work="$(mktemp -d)"
c() { git add -A && git commit -qm "$1"; }
new() { echo "== $1"; mkdir "$work/$1"; cd "$work/$1"; git init -q -b main; echo x > x.txt; c base; }
m() { git merge -q --no-commit "$@" > /dev/null 2>&1; git rev-parse -q --verify MERGE_HEAD > /dev/null || echo "NOT MERGING"; }
fork() { git checkout -q -b work main; }

new rename-from-bin; { seq 1 20; echo "$secret"; } > notes.bin; c bin; git mv notes.bin notes.txt; c rename; show
new rename-from-lock-edit; { seq 1 20; echo "$secret"; } > yarn.lock; c lock; git mv yarn.lock env.txt; echo more >> env.txt; c rename; show
new rename-in-merge; fork; echo w > w; c w; git checkout -q main; { seq 1 20; echo "$secret"; } > notes.bin; c bin; git checkout -q work; m main; git mv notes.bin notes.txt; c merge; show
new rename-into-p12; seq 1 20 > a.txt; c a; git mv a.txt a.p12; c rename; show
new rename-ignored; { seq 1 20; echo "$secret"; } > a.txt; c a; echo "$(git rev-parse HEAD):a.txt:github-pat:21" > .gitleaksignore; c ignore; git mv a.txt b.txt; c rename; show
new trailing-backslash; echo "$secret" > 'leak\'; c leak; show
new odd-names; echo "$secret" > 'a"b.txt'; echo "$secret" > $'t\tab.txt'; echo "$secret" > $'n\nl.txt'; echo "$secret" > '한 글.txt'; echo "$secret" > ' sp  .txt'; c leak; show
new odd-names-conflict; for f in 'a"b.txt' $'t\tab.txt' $'n\nl.txt' '한 글.txt'; do seq 1 9 > "$f"; done; c s; fork; for f in a* t* n* 한*; do sed -i 's/^5$/W/' "$f"; done; c w; git checkout -q main; for f in a* t* n* 한*; do sed -i 's/^5$/M/' "$f"; done; c m; git checkout -q work; m main; for f in a* t* n* 한*; do { echo ok; echo "$secret"; } > "$f"; done; c merge; show
new subject-with-commit; seq 1 9 > f.txt; c s; fork; sed -i 's/^5$/W/' f.txt; c "edit commit rules"; git checkout -q main; git rm -q f.txt; c del; git checkout -q work; m main; { seq 1 9; echo "$secret"; } > f.txt; echo "$secret" > z.txt; c merge; show
new rename-conflict-first; seq 1 30 > a.txt; c s; fork; git mv a.txt b.txt; sed -i 's/^5$/W/' b.txt; c w; git checkout -q main; sed -i 's/^5$/M/' a.txt; c m; git checkout -q work; m main; git mv -f b.txt c.txt 2>/dev/null; { seq 1 30 | sed 's/^5$/R/'; echo "$secret"; } > c.txt; rm -f a.txt b.txt; c merge; echo l > l; c later; show
new nul-conflict; printf 'a\0b\n' > f.dat; c s; fork; printf 'a\0w\n' > f.dat; c w; git checkout -q main; printf 'a\0m\n' > f.dat; c m; git checkout -q work; m main; printf 'a\0r\n%s\n' "$secret" > f.dat; c merge; show
new nul-conflict-clean; printf 'a\0b\n' > f.dat; c s; fork; printf 'a\0w\n' > f.dat; c w; git checkout -q main; printf 'a\0m\n' > f.dat; c m; git checkout -q work; m main; printf 'a\0r\n' > f.dat; c merge; show
new union-attr; seq 1 9 > f.txt; echo '*.txt merge=union' > .gitattributes; c s; fork; sed -i 's/^5$/W/' f.txt; c w; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; git checkout -q work; m main; echo "$secret" >> f.txt; c merge; show
new unset-merge-attr-clean; seq 1 9 > f.txt; echo '*.txt -merge' > .gitattributes; c s; fork; sed -i 's/^5$/W/' f.txt; c w; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; git checkout -q work; m main; echo ok > f.txt; c merge; show
new marker-size; seq 1 9 > f.txt; echo '*.txt conflict-marker-size=32' > .gitattributes; c s; fork; sed -i 's/^5$/W/' f.txt; c w; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; git checkout -q work; m main; echo "$secret" > f.txt; c merge; show
new unrelated; git checkout -q --orphan other; git rm -rfq .; echo o > x.txt; c o; git checkout -q main; m --allow-unrelated-histories other; echo "$secret" > x.txt; c merge; show
new criss-cross; seq 1 9 > f.txt; c s; fork; sed -i 's/^5$/W/' f.txt; c w; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; w="$(git rev-parse work)"; mm="$(git rev-parse main)"; git checkout -q work; m "$mm"; seq 1 9 > f.txt; echo r1 >> f.txt; c x1; git checkout -q main; m "$w"; seq 1 9 > f.txt; echo r2 >> f.txt; c x2; m work; { seq 1 9; echo "$secret"; } > f.txt; c x3; show
new file-directory; fork; echo f > d; c f; git checkout -q main; mkdir d; echo q > d/q; c d; git checkout -q work; m main; git rm -rqf --cached . ; rm -rf d d~*; mkdir d; echo "$secret" > d/q; c merge; show
new symlink-type-merge; ln -s x.txt l.txt; c l; fork; echo w > w; c w; git checkout -q main; echo m > m; c m; git checkout -q work; m main; rm l.txt; echo "$secret" > l.txt; c merge; show
new submodule-conflict; s0="$(git commit-tree -m s0 "HEAD^{tree}")"; s1="$(git commit-tree -m s1 "HEAD^{tree}")"; s2="$(git commit-tree -m s2 "HEAD^{tree}")"; link() { git update-index --add --cacheinfo "160000,$1,sub"; git commit -qm "$2"; }; link "$s0" s; fork; link "$s1" w; git checkout -q main 2>/dev/null; link "$s2" m; t="$(git rev-parse 'work^{tree}')"; git update-ref refs/heads/main "$(git commit-tree -p main -p work -m merge "$t")"; git read-tree HEAD; show
new submodule-conflict-leak; link "$s0" s 2>/dev/null; git update-index --add --cacheinfo "160000,$(git rev-parse HEAD),sub"; git commit -qm s 2>/dev/null; fork; git update-index --add --cacheinfo "160000,$(git rev-parse HEAD~1),sub"; git commit -qm w; git checkout -q main; echo m > m; git add m; git update-index --add --cacheinfo "160000,$(git rev-parse work),sub"; git commit -qm m; echo "$secret" > leak.txt; git add leak.txt; git update-index --cacheinfo "160000,$(git rev-parse HEAD),sub"; git update-ref refs/heads/main "$(git commit-tree -p main -p work -m merge "$(git write-tree)")"; show
new big-threshold; git config core.bigFileThreshold 1k; { head -c 5000 /dev/zero | tr '\0' 'a' | fold -w 50; echo; echo "$secret"; } > big.txt; c big; show
new long-line; { head -c 3000000 /dev/zero | tr '\0' 'a'; printf ' %s \n' "$secret"; } > long.txt; c long; show
new cr-only; printf 'a\r%s\rb\r' "$secret" > cr.txt; c cr; show
new utf8-bom; printf '\xef\xbb\xbf%s\n' "$secret" > bom.txt; c bom; show
new working-tree-encoding; echo 'u.txt working-tree-encoding=UTF-16' > .gitattributes; printf '%s\n' "$secret" | iconv -t UTF-16 > u.txt; c u; show
echo "== mutant: preflight without the new options"
base_merge() { seq 1 9 > f.txt; c s; fork; sed -i 's/^5$/W/' f.txt; c w; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; git checkout -q work; m main; { echo ok; echo "$secret"; } > f.txt; c merge; }
both() { local sha; sha="$(git rev-parse HEAD)"; echo "  pr:     $(exec_step "$run" "$sha" | brief)"; echo "  mutant: $(exec_step "$mutant" "$sha" | brief)"; }
new bad-merge-config; base_merge; git config merge.renameLimit many; both
new readonly-objects; base_merge; chmod 0555 .git/objects; both; chmod 0755 .git/objects
new bad-marker-size; echo '*.txt conflict-marker-size=x' > .gitattributes; base_merge; both
cd "$repo"
echo "== tests with --no-renames in the shared options"
sed -i 's/options=(--text --remerge-diff /options=(--text --remerge-diff --no-renames /' .github/workflows/secrets.yml .github/pr-tool-steps.yml
env -u GITHUB_ACTIONS -u GIT_CONFIG_GLOBAL bun test --timeout 60000 ./scripts/ci/secret-scan.test.ts 2>&1 | grep -aE '^\(fail\)|^ *[0-9]+ (pass|fail)|expect\(|Received' | head -20
exit 0
