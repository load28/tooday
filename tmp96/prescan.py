# gitleaks 8.30.1 generic-api-key 규칙을 어림한 것. push 전에 추가된 줄을 본다. 통과해도 진짜 검사를 대신하지 않는다.
import math,re,subprocess,sys
rx=re.compile(r"""[\w.-]{0,50}?(?:access|auth|api|credential|creds|key|passw(?:or)?d|secret|token)(?:[ \t\w.-]{0,20})[\s'"]{0,3}(?:=|>|:{1,3}=|\|\||:|=>|\?=|,)[\x60'"\s=]{0,5}([\w.=-]{10,150}|[a-z0-9][a-z0-9+/]{11,}={0,3})(?:[\x60'"\s;]|\\[nr]|$)""",re.I)
def H(s): return -sum(s.count(c)/len(s)*math.log2(s.count(c)/len(s)) for c in set(s))
bad=0
for l in subprocess.run(['git','diff','-U0',*sys.argv[1:]],capture_output=True,text=True).stdout.splitlines():
    if l.startswith('+') and not l.startswith('+++'):
        for m in rx.finditer(l):
            if H(m[1])>=3.5 and re.search(r'\d',m[1]): bad+=1; print(l[:160])
print('의심',bad)
