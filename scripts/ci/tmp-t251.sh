#!/usr/bin/env bash
set -uo pipefail
secret="ghp_$(python3 -c "print(''.join('0123456789abcdefghijklmnopqrstuvwxyz'[(i*7)%36] for i in range(36)))")"
repo="$PWD"; work="$(mktemp -d)"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
c() { git add -A && git commit -qm "$1"; }
G="gitleaks detect --source . --redact --no-banner --no-color --verbose"
show() { local label="$1"; shift; out="$("$@" 2>&1)"; code=$?; printf '  %-26s exit=%s %s\n' "$label" "$code" "$(grep -aE '^Fingerprint:' <<<"$out" | sed -E "s/$(git rev-parse HEAD)/HEAD/;s/([0-9a-f]{7})[0-9a-f]{33}/\1/" | sort | tr '\n' ' ')"; }
all() { for o in "" "--text " "--text --remerge-diff " "--text -m " "--text --diff-merges=first-parent "; do show "[$o]" $G --log-opts="$o$1"; done; }

echo "== ignored finding, then main merged into the branch, then PR merge commit"
mkdir "$work/i"; cd "$work/i"; git init -q -b main; seq 1 20 > f.txt; c base; git checkout -q -b work; echo "$secret" > fixture.txt; c fixture
echo "$(git rev-parse HEAD):fixture.txt:github-pat:1" > .gitleaksignore; c ignore
git checkout -q main; echo m > m.txt; c m; git checkout -q work; git merge -q main -m merge; echo branch; all "$(git rev-parse HEAD)"
git checkout -q --detach main; git merge -q --no-ff work -m pr; echo "PR merge commit"; all "$(git rev-parse HEAD)"

echo "== conflict in the file that holds an ignored finding"
mkdir "$work/j"; cd "$work/j"; git init -q -b main; seq 1 20 > f.txt; echo "$secret" >> f.txt; c base
echo "$(git rev-parse HEAD):f.txt:github-pat:21" > .gitleaksignore; c ignore
git checkout -q -b work; sed -i 's/^20$/W/' f.txt; c w; git checkout -q main; sed -i 's/^20$/M/' f.txt; c m; git checkout -q work; git merge -q main >/dev/null; sed -i '/^<<<<<<< /d;/^=======$/d;/^>>>>>>> /d' f.txt; c merge; all "$(git rev-parse HEAD)"

echo "== octopus with -m"
mkdir "$work/o"; cd "$work/o"; git init -q -b main; echo a > a.txt; c base; for b in o1 o2; do git checkout -q -b $b main; echo $b > $b.txt; c $b; done; git checkout -q main; echo z > z.txt; c z; git merge -q --no-commit o1 o2 >/dev/null 2>&1; echo "$secret" > leak.txt; c octo; all "$(git rev-parse HEAD)"

echo "== git command = detect command"
cd "$work/i"; show "git" gitleaks git . --redact --no-banner --no-color --verbose --log-opts="--text -m $(git rev-parse HEAD)"
cd "$repo"
