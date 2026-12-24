import json,re,subprocess,sys,time
sha=sys.argv[1]; R='repos/load28/tooday/actions'
gh=lambda p:subprocess.run(['gh','api',p],capture_output=True,text=True).stdout
for _ in range(int(sys.argv[2])):
    runs=[r for r in json.loads(gh(f'{R}/runs?branch=claude/project-thread-vciv9g&per_page=20'))['workflow_runs'] if r['name']=='tmp358' and r['head_sha'].startswith(sha)]
    if runs and runs[0]['status']=='completed': break
    time.sleep(8)
print('run',runs[0]['id'],runs[0]['status'])
for j in json.loads(gh(f"{R}/runs/{runs[0]['id']}/jobs?per_page=50"))['jobs']:
    print('===',j['name'],j['status'],j['conclusion'])
    if j['status']!='completed': continue
    on=False
    for l in gh(f"{R}/jobs/{j['id']}/logs").splitlines():
        l=re.sub(r'\x1b\[[0-9;]*m','',l.split(' ',1)[-1])
        if 'Post job cleanup' in l: break
        if on and '##[' not in l: print(l[:400])
        if '##[endgroup]' in l: on='run.sh' in prev
        if '##[group]' in l: prev=l
