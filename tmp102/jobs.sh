case $1 in
src) cd node_modules/@tanstack 2>/dev/null; echo SRC-BEGIN; tar cz --dereference db/src react-db/src query-db-collection/src 2>/dev/null | base64 -w 200; echo SRC-END; ls -d /home/runner/work/tooday/tooday/node_modules/@tanstack/* | tr '\n' ' '; cat db/package.json | grep '"version"' ;;
cookies) shift; ap "$@"; buildweb; timeout 420 bun --no-install tmp102/cookies.ts "$*" ;;
order) probe order ;;
esac
