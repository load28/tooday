exec(open('tmp354/screens.mut.py').read())
MUTANTS=[m for m in MUTANTS if not m[0].startswith(('화면 모듈','미리 받지 않음(첫'))]
