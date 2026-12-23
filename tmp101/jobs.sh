case $1 in
fuzzmain) export BUDGET=45 STEPS=25 FROM=$2; probe fuzz ;;
fuzz305) ap T305; export BUDGET=45 STEPS=25 FROM=$2; probe fuzz ;;
web305) ap T305; web ;;
chk305) ap T305; checks ;;
esac
