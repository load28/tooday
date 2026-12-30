. rv377/lib.sh
use $1; [ $2 != 0 ] && slow $2
for i in $(seq $3); do [ $4 = flush ] && flush; echo "== $1 delay=$2 #$i $4"; app; done
