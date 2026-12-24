exec(open('tmp354/web.mut.py').read())
TEST='cd apps/web && NO_COLOR=1 bunx --no-install vitest run src/entities 2>&1'
MUTANTS=[m for m in MUTANTS if m[0] in ('뷰를 안 정리함','복원에 처음 값을 안 줌')]
