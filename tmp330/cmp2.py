
def rd(p): return [l.rstrip("\n").split("\t") for l in open(p)]
new,main,one=rd('/tmp/new.full'),rd('/tmp/main.full'),rd('/tmp/main.one')
S={'둘째','둘째 답'}; bare=lambda f:('>'.join(t for t in f[3].split('>') if t not in S),f[5].split('/')[0])
K={'back','late'}; m={(f[0],f[1]) for f in main}; o={bare(f) for f in one if f[0] in K}
ex=[f for f in new if f[0] in K and (f[0],f[1]) not in m]
print('## PR만', len(ex), '| 그중 둘째 저장 없는 main에도 옛 값이 보임', sum(bare(f) in o for f in ex)); 
for f in [f for f in ex if bare(f) not in o][:6]: print('## 남음',' | '.join(f)[:500])
