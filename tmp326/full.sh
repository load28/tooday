cd apps/bff; export NO_COLOR=1
bun test src > /tmp/a 2>&1; echo "## full exit $?"; grep -E '^\(fail\)|^ *[0-9]+ (pass|fail)$|^Ran' /tmp/a
