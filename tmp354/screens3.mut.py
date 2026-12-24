exec(open('tmp354/screens.mut.py').read())
MUTANTS=[m for m in MUTANTS if m[0].startswith('미리 받지 않음(로그인)')]
