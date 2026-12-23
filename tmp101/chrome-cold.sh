#!/usr/bin/env bash
# $1: cold | version | warm
snap() { awk '$3 ~ /^(sd[a-z]|nvme[0-9]n[0-9]|vd[a-z])$/ {printf "%s read %.0fMB %sms ", $3, $6/2048, $7}' /proc/diskstats; awk '/^cpu /{print "iowait",$6,"idle",$5}' /proc/stat; }
ms() { echo $(( $(date +%s%N) / 1000000 )); }
nproc; free -m | sed -n 2p; uptime; readlink -f "$(which google-chrome)"; du -sh /opt/google/chrome
snap
case $1 in
version) a=$(ms); google-chrome --version; echo "version $(( $(ms) - a ))ms"; snap ;;
warm) a=$(ms); cat /opt/google/chrome/* > /dev/null 2>&1; echo "cat $(( $(ms) - a ))ms"; snap ;;
esac
for n in 1 2 3; do
  p=$(mktemp -d); a=$(ms)
  google-chrome --headless=new --no-sandbox --disable-features=BackForwardCache --remote-debugging-port=0 --user-data-dir=$p > /tmp/c$n.log 2>&1 & c=$!
  last=0
  until [ -s $p/DevToolsActivePort ]; do sleep 0.05; t=$(( ($(ms) - a) / 1000 )); if [ $t -gt $last ]; then last=$t; echo "  ${t}s procs $(pgrep -c chrome) state $(ps -o stat= -C chrome | tr -d '\n ') wchan $(cat /proc/$c/wchan 2>/dev/null) files $(ls $p | wc -l) $(snap)"; fi; [ $t -gt 90 ] && break; done
  echo "start$n port $(( $(ms) - a ))ms"; port=$(head -1 $p/DevToolsActivePort); until curl -sf -X PUT "http://127.0.0.1:$port/json/new?about:blank" > /dev/null; do sleep 0.05; done; echo "start$n page $(( $(ms) - a ))ms"; snap
  kill $c; wait $c 2>/dev/null; grep -iE 'error|timeout|dbus' /tmp/c$n.log | head -5
done
