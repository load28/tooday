import subprocess,sys
F='apps/web/src/app/reload-on-missing-entry.ts'; R='apps/web/src/routes/__root.tsx'
O=" && target.src.startsWith(location.origin + '/')"
M=[('unchanged',F,'reload();','reload();'),
('bubble',F,'  true,\n',''),
('always',F,'    if (sessionStorage.getItem(reloadedKey)) return;\n',''),
('unsaved',F,"    sessionStorage.setItem(reloadedKey, '1');\n",''),
('one-key',F,"'tooday:reloaded:' + target.src","'tooday:reloaded:'"),
('any-element',F,'(target instanceof HTMLScriptElement'+O+')',"(target instanceof HTMLElement && (target.src ?? target.href).startsWith(location.origin + '/'))"),
('any-origin',F,O,''),
('everything',F,"    if (!(target instanceof HTMLScriptElement"+O+")) return;\n",''),
('other-origin-only',F,'target.src.startsWith','!target.src.startsWith'),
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
