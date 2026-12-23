import re
p = 'apps/bff/src/modules/task/router.ts'
s = open(p).read()
add = "\n      console.log(JSON.stringify({ message: 'tmp_read' }));\n      await Bun.sleep(Number(process.env.SLOW));"
s, n = re.subn(r'\.query\(async \(\{[^}]*\}\)[^{]*=> \{', lambda m: m.group(0) + add, s)
open(p, 'w').write(s)
print('늦춘 조회', n, flush=True)
