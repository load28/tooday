exec(open('tmp354/web.mut.py').read())
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/app/session-lost.test.ts src/app/import-or-reload.test.ts src/router.test.ts 2>&1'
KEEP=('떠난 뒤 확인을 뺌','신호를 안 넘김','신호를 버림','코드를 안 기다림','실패해도 새로 안 엶')
MUTANTS=[m for m in MUTANTS if m[0] in KEEP]+[('첫 주소에서 미리 안 받음',I,"    context.prefetchSignedInCode();\n",""),('첫 주소에서 확인한 뒤에 받음',I,"    context.prefetchSignedInCode();\n    const user = await context.auth.resolveUser();\n","    const user = await context.auth.resolveUser();\n    context.prefetchSignedInCode();\n"),('떠난 뒤 확인을 뺌 2',A,"    signal.throwIfAborted();\n","")]
