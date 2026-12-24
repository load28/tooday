cd apps/web
R=$(readlink -f node_modules/@tanstack/react-router); C=$(readlink -f $R/../router-core); F=$(readlink -f node_modules/@tanstack/react-form); FC=$(readlink -f $F/../form-core)
echo "## $R $C $FC"
echo "#### CLIENT"; sed -n 1840,2130p $C/src/load-client.ts; echo ....; sed -n 2540,2580p $C/src/load-client.ts; sed -n 85,140p $C/src/stores.ts; sed -n 600,640p $C/src/router.ts
echo "#### RESET"; awk '/^  reset = /{p=1} p{print; n++} n>40{exit}' $FC/src/FormApi.ts
