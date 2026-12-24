import subprocess,sys,re
g=subprocess.run(['git','show','8a38615:tmp315/gen.py'],capture_output=True,text=True).stdout
g=g.replace('claude/project-thread-m5n8q4','claude/project-thread-t0qugb').replace('tmp315','tmp331').replace('timeout-minutes: 14','timeout-minutes: 20')
exec(g)
