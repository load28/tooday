case $1 in
fuzzmain) export BUDGET=150 STEPS=25; probe fuzz ;;
openmain) probe open ;;
chrome) bash tmp101/chrome-cold.sh $2 ;;
esac
