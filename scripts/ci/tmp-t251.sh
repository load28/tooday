#!/usr/bin/env bash
set -uo pipefail
git --version; gitleaks version
secret="ghp_$(python3 -c "print(''.join('0123456789abcdefghijklmnopqrstuvwxyz'[(i*7)%36] for i in range(36)))")"
repo="$PWD"
work="$(mktemp -d)"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
c() { git add -A && git commit -qm "$1"; }
base() { rm -rf "$work/$1"; mkdir "$work/$1"; cd "$work/$1"; git init -q -b main; seq 1 20 > f.txt; echo x > g.txt; c base; }
fork() { git checkout -q -b work; sed -i 's/^5$/W5/' "${1:-f.txt}"; echo w > w.txt; c w; git checkout -q main; sed -i 's/^5$/M5/' "${1:-f.txt}"; echo m > m.txt; c m; git checkout -q work; }
resolve() { sed -i '/^<<<<<<< /d;/^=======$/d;/^>>>>>>> /d;s/^M5$/'"$1"'/' "$2"; }
later() { for i in 1 2 3; do echo "$i" > "later$i.txt"; c "later $i"; done; }

base plain; echo "$secret" > leak.txt; c leak; later
base conflict; fork; git merge -q main >/dev/null; resolve "$secret" f.txt; c merge; later
base conflict-commit-name; seq 1 20 > commit.txt; c add; fork commit.txt; git merge -q main >/dev/null; resolve "$secret" commit.txt; c merge
base conflict-korean; seq 1 20 > "커밋 글.txt"; c add; fork "커밋 글.txt"; git merge -q main >/dev/null; resolve "$secret" "커밋 글.txt"; c merge
base merge-clean-file; fork; git merge -q main >/dev/null; resolve ok f.txt; echo "$secret" >> g.txt; c merge
base merge-new-file; fork; git merge -q main >/dev/null; resolve ok f.txt; echo "$secret" > leak.txt; c merge
base merge-then-removed; fork; git merge -q main >/dev/null; resolve ok f.txt; echo "$secret" > leak.txt; c merge; git rm -q leak.txt; c rm
base leak-before-conflict; echo "$secret" > leak.txt; c leak; fork; git merge -q main >/dev/null; resolve ok f.txt; c merge; later
base modify-delete; git checkout -q -b work; sed -i "s/^5\$/W5/" f.txt; c w; git checkout -q main; git rm -q f.txt; c del; git checkout -q work; git merge -q main >/dev/null; echo "$secret" >> f.txt; c merge
base octopus; for b in o1 o2; do git checkout -q -b $b main; echo $b > $b.txt; c $b; done; git checkout -q main; echo z > z.txt; c z; git merge -q --no-commit o1 o2 >/dev/null 2>&1; echo "$secret" > leak.txt; c octo; git log -1 --format='octopus parents: %p'
base attr; printf '*.md -diff\n' > .gitattributes; echo "$secret" > leak.md; c leak
base attr-binary; printf '*.md binary\n' > .gitattributes; echo "$secret" > leak.md; c leak
base nul; printf 'a\0b\n%s\n' "$secret" > leak.txt; c leak
base leak-before-binaries; echo "$secret" > leak.txt; c leak; for i in 1 2 3 4 5; do head -c 300000 /dev/urandom > "r$i.bin"; c "bin $i"; done; cp "$repo"/docs/tasks/assets/T050/*.png .; c png; for i in 1 2 3; do head -c 200000 /dev/urandom > "r$i.bin"; c "bin again $i"; done
base random-only; for i in $(seq 1 10); do head -c 1000000 /dev/urandom > "r$i.bin"; c "bin $i"; done
base clean; fork; git merge -q main >/dev/null; resolve ok f.txt; c merge; later

empty="$(git hash-object -t tree /dev/null)"
run() { local label="$1"; shift; out="$("$@" 2>&1)"; code=$?; files="$(grep -aE '^File:' <<<"$out" | sort | uniq -c | awk '{$1=$1};1' | tr '\n' ';')"; printf '  %-14s exit=%s commits=%s errs=%s %s\n' "$label" "$code" "$(grep -aoE '[0-9]+ commits scanned' <<<"$out" | cut -d' ' -f1)" "$(grep -acE ' ERR | WRN .*(partial|git)' <<<"$out")" "$files"; }
G="gitleaks detect --source . --redact --no-banner --no-color --verbose"
for d in "$work"/*/; do cd "$d"; sha="$(git rev-parse HEAD)"; echo "== $(basename "$d")"
  run now $G --log-opts="$sha"
  run text $G --log-opts="--text $sha"
  run remerge $G --log-opts="--remerge-diff $sha"
  run text+remerge $G --log-opts="--text --remerge-diff $sha"
  run attr-source env GIT_ATTR_SOURCE="$empty" $G --log-opts="$sha"
  run dir gitleaks dir . --redact --no-banner --no-color --verbose
  echo "  preflight stderr: [$(git log -p -U0 --no-renames --text --remerge-diff "$sha" 2>&1 >/dev/null)] octopus: [$(git rev-list --min-parents=3 "$sha" | cut -c1-7)]"
done
cd "$repo"; sha="$(git rev-parse origin/main)"
echo "== real repo"
for r in "$sha" --all; do for o in "" "--text " "--remerge-diff " "--text --remerge-diff " "--text -m "; do s=$(date +%s%N); out="$($G --log-opts="$o$r" 2>&1)"; code=$?; e=$(( ($(date +%s%N)-s)/1000000 )); echo "[$o${r:0:7}] exit=$code ${e}ms $(grep -aoE '[0-9]+ commits scanned|leaks found: [0-9]+|no leaks found' <<<"$out" | tr '\n' ' ')"; grep -aE '^Fingerprint:' <<<"$out" | sort | uniq -c | head -20; done; done
echo "== real tree (dir)"; out="$(gitleaks dir . --redact --no-banner --no-color --verbose 2>&1)"; echo "exit=$?"; grep -aE '^Fingerprint:|leaks found' <<<"$out" | head
exit 0
