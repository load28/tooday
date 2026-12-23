export BUDGET=45 STEPS=25
case $1 in
fuzzmain) FROM=$2; export FROM; probe fuzz ;;
fuzz) shift; FROM=$1; export FROM; shift; ap "$@"; probe fuzz ;;
web) shift; ap "$@"; web ;;
chk) shift; ap "$@"; checks ;;
open) shift; ap "$@"; probe open ;;
esac
