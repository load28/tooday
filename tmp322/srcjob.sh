cd apps/web
R=$(readlink -f node_modules/@tanstack/react-router); C=$(readlink -f $R/../router-core); F=$(readlink -f node_modules/@tanstack/react-form); FC=$(readlink -f $F/../form-core)
echo "## $R $C $FC"
cat $R/src/Transitioner.tsx
echo "#### ROUTER"; grep -nE "latestLoadPromise|commitLocationPromise|status: '|isLoading|resolvedLocation|emit\(|onResolved|onRendered" $C/src/router.ts $C/src/load-matches.ts $C/src/*.ts $R/src/*.tsx | sort -u
echo "#### LOAD"; awk '/^  load: LoadFn/{p=1} p{print} /^  startViewTransition/{exit}' $C/src/router.ts
echo "#### BEFORELOAD"; awk '/^  beforeLoad = /{p=1} p{print} /^  load: LoadFn/{exit}' $C/src/router.ts
echo "#### COMMIT"; awk '/^  commitLocation: /{p=1} p{print} /^  beforeLoad = /{exit}' $C/src/router.ts
echo "#### SUBMIT"; awk '/^  async _handleSubmit|^  _handleSubmit/{p=1} p{print; n++} n>220{exit}' $FC/src/FormApi.ts
