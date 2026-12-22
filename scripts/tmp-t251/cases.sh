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
new conflict-path; conflict f.txt; scan "$(git rev-parse HEAD)" | brief
echo "$(git rev-parse HEAD):b/f.txt:github-pat:2" > .gitleaksignore; c ignore; echo "-- ignored as b/f.txt"; scan "$(git rev-parse HEAD)" | brief
new conflict-commit-path; conflict commit.txt; scan "$(git rev-parse HEAD)" | brief
new revived-ignored; printf 'a\n%s\nb\n' "$secret" > f.txt; c base; echo "$(git rev-parse HEAD):f.txt:github-pat:2" > .gitleaksignore; c ignore; git checkout -qb work; echo w > w; c w; git checkout -q main; printf 'a\nb\n' > f.txt; c m; git checkout -q work; git merge -q -s ours main -m merge; scan "$(git rev-parse HEAD)" | brief
new utf16; printf '%s\n' "$secret" | iconv -t UTF-16 > f.txt; c base; scan "$(git rev-parse HEAD)" | brief
new zip; echo "$secret" > f.txt; python3 -c "import zipfile; zipfile.ZipFile('f.zip','w',zipfile.ZIP_DEFLATED).write('f.txt')"; rm f.txt; c base; scan "$(git rev-parse HEAD)" | brief
new png; printf '%s\n' "$secret" > f.png; c base; scan "$(git rev-parse HEAD)" | brief
new octopus; echo a > a; c base; for b in o1 o2; do git checkout -qb $b main; echo $b > $b; c $b; done; git checkout -q main; echo z > z; c z; git merge -q --no-commit o1 o2 > /dev/null 2>&1; echo "$secret" > leak.txt; c octo; git log -1 --format='%H parents %p'; scan "$(git rev-parse HEAD)"
exit 0
