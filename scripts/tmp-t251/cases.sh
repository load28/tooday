set -uo pipefail
git --version; gitleaks version
repo="$PWD"
run="$(bun -e 'const w = Bun.YAML.parse(await Bun.file(".github/workflows/secrets.yml").text()); console.log(w.jobs.secrets.steps.find((s) => s.name === "Scan for secrets").run)')"
scan() { SCAN_RANGE="$1" bash --noprofile --norc -eo pipefail -c "$run" 2>&1; echo "exit=$?"; }
brief() { grep -aE '^(File|Fingerprint):|commits scanned|leaks found|부모|exit='; }
echo "== real history"
for r in "$(git rev-parse HEAD)" --all; do s=$(date +%s%N); scan "$r" | brief; echo "$(( ($(date +%s%N)-s)/1000000 ))ms"; done
secret="ghp_$(python3 -c "print(''.join('0123456789abcdefghijklmnopqrstuvwxyz'[(i*7)%36] for i in range(36)))")"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
work="$(mktemp -d)"
c() { git add -A && git commit -qm "$1"; }
new() { echo "== $1"; mkdir "$work/$1"; cd "$work/$1"; git init -q -b main; }
conflict() { seq 1 9 > "$1"; c base; git checkout -qb work; sed -i 's/^5$/W/' "$1"; c w; git checkout -q main; sed -i 's/^5$/M/' "$1"; c m; git checkout -q work; git merge -q main > /dev/null; { echo ok; echo "$secret"; } > "$1"; c merge; }
fp() { echo "$1:$2:github-pat:$3" >> .gitleaksignore; }
head() { scan "$(git rev-parse HEAD)" | brief; }
new ignored-then-renamed; seq 1 20 > f.txt; echo "$secret" >> f.txt; c base; fp "$(git rev-parse HEAD)" f.txt 21; c ignore; git checkout -qb work; sed -i 's/^3$/W/' f.txt; c w; git checkout -q main; echo "-- main before rename"; head
git mv f.txt g.txt; c rename; echo "-- main after rename"; head; fp "$(git rev-parse HEAD)" g.txt 21; c ignore2; echo "-- main after second exception"; head
git checkout -q work; git merge -q main -m merge; git ls-files | tr '\n' ' '; echo "-- work merged main (rename vs edit)"; head
git checkout -q --detach main; git merge -q --no-ff work -m pr; echo "-- PR merge commit"; head
new modify-delete-subject; seq 1 9 > f.txt; echo z > z.txt; c base; git checkout -qb work; git rm -q f.txt; c "edit commit rules"; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; git merge -q work > /dev/null; { seq 1 9; echo "$secret"; } > f.txt; echo "$secret" > z.txt; c merge; head
new hashless-exception; echo x > x; c base; echo "$secret" > f.txt; c one; echo "f.txt:github-pat:1" > .gitleaksignore; c ignore; git rm -q f.txt; c rm; echo "$secret" > f.txt; c two; head
new backslash; echo "$secret" > 'leak\'; c leak; head
new backslash-hides-others; echo "$secret" > a.txt; c older; echo x > 'x\'; echo "$secret" > z.txt; c same; head
new marker-size; echo "$secret" > leak.txt; c leak; printf '*.txt conflict-marker-size=abc\n' > .gitattributes; c attr; git checkout -qb work; echo w > c.txt; c w; git checkout -q main; echo m > c.txt; c m; git merge -q work > /dev/null 2>&1; echo ok > c.txt; c merge; h="$(git rev-parse HEAD)"
echo "stderr without --remerge-diff: [$(git log -p -U0 --no-renames --text "$h" 2>&1 > /dev/null)]"; echo "stderr with: [$(git log -p -U0 --no-renames --text --remerge-diff "$h" 2>&1 > /dev/null)]"; scan "$h"
exit 0
