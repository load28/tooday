case $1 in
src) cd $(readlink -f apps/web/node_modules/@tanstack/react-db)/../db; pwd; grep '"version"' package.json; tar cJ --dereference src | base64 -w 200 > /tmp/s; wc -c /tmp/s; echo SRC-BEGIN; cat /tmp/s; echo; echo SRC-END ;;
chk) shift; ap "$@"; checks ;;
web) shift; ap "$@"; web ;;
esac
