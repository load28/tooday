. rv377/lib.sh
use $1
for i in 1 2; do flush; echo "PROBE == $1 $i"; timeout -k 5 110 bun test ./scripts/signed-in-screens.test.ts > /tmp/out.txt 2>&1; echo "PROBE exit $?"; grep -aE "\((pass|fail)\)|^error:|^ *[0-9]+ (pass|fail)|Ran " /tmp/out.txt | cut -c1-260 | sed 's/^/PROBE /'; pkill -f remote-debugging-port || true; done
