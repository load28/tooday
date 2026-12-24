. tmp362/lib.sh
PGC=$(docker ps -q --filter ancestor=postgres:16@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a | head -1)
docker build -q -f apps/bff/Dockerfile -t tooday-bff . >/dev/null; docker build -q -f apps/web/Dockerfile -t tooday-web . >/dev/null
check good tooday-web 12
P=/app/.output/public/assets
big="\$(ls -S $P/*.js | head -1)"
derive m1 "rm $P/*.br";                       check no_br_files m1
derive m2 "rm $P/*.css.br";                   check no_css_br m2
derive m3 "rm $P/*.css.gz";                   check no_css_gz m3
derive m4 "f=$big; rm \$f \$f.br \$f.gz";     check big_all_missing m4
derive m5 "f=$big; rm \$f";                   check big_plain_missing m5
derive m6 "f=$big; : > \$f.br";               check big_br_empty m6
derive m7 "f=$big; head -c 1000 \$f.br > /tmp/x; cat /tmp/x > \$f.br"; check big_br_cut m7
derive m8 "f=$big; cp \$f \$f.br";            check br_holds_plain m8
derive m9 "grep -rl 'Accept-Encoding' /app/.output/server | xargs sed -i 's/\"Vary\", \"Accept-Encoding\"/\"X-Vary\", \"Accept-Encoding\"/; s/\`Vary\`, \`Accept-Encoding\`/\`X-Vary\`, \`Accept-Encoding\`/'; grep -rc X-Vary /app/.output/server | grep -v ':0' | head -3 >&2"; check no_vary m9
derive m10 "for f in \$(ls $P/*.js | grep -v index-); do rm -f \$f.br; done"; check only_index_has_br m10
