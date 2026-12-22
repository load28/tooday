set -u
repo=$PWD
fake="ghp_$(openssl rand -hex 18)"
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=t@example.com
write_objects() { # range dir
  local o; o="$(git rev-list --objects --filter=tree:0 --no-object-names "$1")"
  for h in $o; do git cat-file -p "$h" > "$2/$h"; done
}
write_messages() { for h in $(git rev-list "$1"); do git log -1 --format=%B "$h" > "$2/$h"; done; }
dirscan() { (cd "$1" && gitleaks dir . --gitleaks-ignore-path "$repo" --redact --no-banner --verbose); echo "exit $?"; }
git --version; gitleaks version; nproc; ulimit -n
echo "=== real history"
for range in "$GITHUB_SHA" --all; do
  d=$(mktemp -d); time write_objects "$range" "$d"; echo "raw $range: $(ls "$d" | wc -l) objects, $(cat "$d"/* | wc -c) bytes; signed $(grep -l '^gpgsig' "$d"/* | wc -l); trees/blobs $(for h in $(ls "$d"); do git cat-file -t "$h"; done | sort | uniq -c | tr '\n' ' ')"
  time dirscan "$d"
  d=$(mktemp -d); write_messages "$range" "$d"; echo "message $range: $(cat "$d"/* | wc -c) bytes"; dirscan "$d"
done
echo "=== stdin, all at once"; git log --all --format=%B | gitleaks stdin --redact --no-banner --verbose; echo "exit $?"
echo "=== lines with keyword in real raw"; cat "$d"/* | grep -ciE 'auth|key|token|secret|api|access|passw|creds'
new() { r=$(mktemp -d); cd "$r"; git init -q -b main; echo a > a.txt; git add .; git commit -q -m base; }
one() { # name range
  d=$(mktemp -d); write_objects "$2" "$d"; echo "--- $1 [$2] objects=$(ls "$d" | wc -l)"; out=$(dirscan "$d" 2>&1); echo "$out" | grep -E '^(File|Line|Fingerprint|RuleID|exit)|leaks|scanned'; case "$out" in *"$fake"*) echo "SECRET PRINTED";; esac
  echo "old: $(gitleaks detect --source . --log-opts="--no-renames --text --remerge-diff $2" --redact --no-banner 2>&1 | grep -E 'leaks')"
}
new; git commit -q --allow-empty -m "제목" -m "본문 $fake 끝"; one body HEAD; last=$(git rev-parse HEAD)
git commit -q --allow-empty -m next; one "body older" HEAD
printf '%s:github-pat:%s\n' "$last" "$(git cat-file -p "$last" | grep -n "$fake" | cut -d: -f1)" > .gitleaksignore; repo=$PWD; one "ignored" HEAD; repo=/nonexistent; one "ignored but ignore path missing" HEAD
new; git commit -q --allow-empty -m "$fake"; one subject HEAD
new; git commit -q --allow-empty -m "x" -m "Reviewed-by: $fake"; one trailer HEAD
new; git tag -a v1 -m "tag $fake"; one "annotated tag" HEAD; one "annotated tag" --all; one "annotated tag" "$(git rev-parse v1)"; one "tag peeled" "$(git rev-parse v1^{commit})"
new; git checkout -q -b other; git commit -q --allow-empty -m "$fake"; git checkout -q main; one "other branch" HEAD; one "other branch" --all
new; git checkout -q -b w; git commit -q --allow-empty -m w; git checkout -q main; git merge -q --no-ff -m "merge $fake" w; one "merge message" HEAD
new; GIT_AUTHOR_NAME="$fake" git commit -q --allow-empty -m x; one "author name" HEAD
new; git -c i18n.commitEncoding=EUC-KR commit -q --allow-empty -F <(printf '\xb0\xa1 %s\n' "$fake"); one "euc-kr message" HEAD
new; key=$(openssl genrsa 2048 2>/dev/null); git commit -q --allow-empty -m "k" -m "$key"; one "pem" HEAD
new; git commit -q --allow-empty -m "$fake gitleaks:allow"; one "allow comment" HEAD
new; head -c 300000 /dev/urandom | base64 | cat - <(echo "$fake") > /tmp/big; git commit -q --allow-empty -F /tmp/big; one "big message, secret at end" HEAD
new; printf 'PK\x03\x04 %s\n' "$fake" > /tmp/pk; git commit -q --allow-empty -F /tmp/pk; one "PK header" HEAD
d=$(mktemp -d); git log -1 --format=%B > "$d/$(git rev-parse HEAD)"; echo "message only, PK header:"; dirscan "$d" 2>&1 | tail -3
echo "=== empty dir"; dirscan "$(mktemp -d)"
echo "=== missing dir"; gitleaks dir /nope --no-banner; echo "exit $?"
echo "=== unreadable file"; d=$(mktemp -d); echo "$fake" > "$d/a"; chmod 000 "$d/a"; dirscan "$d"
echo "=== too few file handles"; d=$(mktemp -d); for i in $(seq 200); do echo "$fake" > "$d/$i"; done; for n in 1024 40 20 12; do (ulimit -n $n; cd "$d"; gitleaks dir . --redact --no-banner 2>&1 | tail -1); done
echo "=== not found range"; new; git rev-list --objects --filter=tree:0 --no-object-names "$(printf '0%.0s' $(seq 40))"; echo "exit $?"
