import subprocess,sys
F='apps/web/src/app/reload-on-missing-entry.ts'; R='apps/web/src/routes/__root.tsx'
O=" && target.nonce === nonce"
M=[('unchanged',F,'reload();','reload();'),
('bubble',F,'    true,\n',''),
('always',F,'    if (sessionStorage.getItem(reloadedKey)) return;\n',''),
('unsaved',F,"    sessionStorage.setItem(reloadedKey, '1');\n",''),
('one-key',F,"'tooday:reloaded:' + file","'tooday:reloaded:'"),
('any-element',F,'instanceof HTMLScriptElement','instanceof HTMLElement'),
('nonce-only',F,'target instanceof HTMLScriptElement && ',''),
('any-nonce',F,O,''),
('without-nonce',F,'target.nonce === nonce','target.nonce !== nonce'),
('everything',F,'if (sentWithDocument) ',''),
('at-once',F,"addEventListener('load', () => reloadOnce(target.src))",'reloadOnce(target.src)'),
('saved-at-error',F,"if (sentWithDocument) addEventListener('load', () => reloadOnce(target.src));","if (!sentWithDocument || sessionStorage.getItem('tooday:reloaded:' + target.src)) return; sessionStorage.setItem('tooday:reloaded:' + target.src, '1'); addEventListener('load', () => location.reload());"),
('never',F,'    location.reload();\n',''),
('not-in-document',R,'RESTORED_DOCUMENT_SCRIPT + RELOAD_ON_MISSING_ENTRY_SCRIPT','RESTORED_DOCUMENT_SCRIPT'),
]
kind=sys.argv[1]; names=sys.argv[2:]
UNIT="cd apps/web && vitest run src/app/reload-on-missing-entry.test.ts"
CHROME="bun test ./scripts/signed-in-screens.test.ts -t '진입 스크립트를|두 스크립트는'"
for n,f,a,b in M:
    if names and n not in names: continue
    src=open(f).read()
    if src.count(a)!=1: print('## NOT FOUND',n,src.count(a)); continue
    open(f,'w').write(src.replace(a,b))
    r=subprocess.run(['bash','-c',UNIT if kind=='unit' else CHROME],capture_output=True,text=True)
    open(f,'w').write(src)
    o=r.stdout+r.stderr
    bad=sorted({l.strip()[:170] for l in o.splitlines() if ' FAIL ' in l or '(fail)' in l})
    print('##',kind,'caught' if r.returncode else 'PASSED',n,len(bad),' // '.join(bad),flush=True)
    if n=='unchanged' and r.returncode: print(o[-4000:])
