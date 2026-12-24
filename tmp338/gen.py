import sys
head='''name: tmp338
on:
  push:
    branches: [claude/project-thread-k4dsvu]
permissions:
  contents: read
defaults:
  run:
    shell: bash
jobs:
'''
src=open('/tmp/dev.yml').read()
i=src.index('    services:'); j=src.index('    steps:',i); services=src[i:j]
steps=src[j:src.index('      - run: bash',j)]
out=head
for k,job in enumerate(sys.argv[1:]):
    out+=f"  j{k}_{job.split()[0]}:\n    runs-on: ubuntu-latest\n    timeout-minutes: 20\n"+(services if job.startswith('chrome') else '')+steps+f"      - run: bash tmp338/run.sh {job}\n"
open('.github/workflows/tmp338.yml','w').write(out)
