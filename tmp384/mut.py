import subprocess
F='apps/web/src/app/reload-on-missing-entry.ts'; R='apps/web/src/routes/__root.tsx'
M=[('unchanged',F,'reload();','reload();'),
('late-current-script',F,'target.nonce === nonce','target.nonce === document.currentScript.nonce'),
('nonce-attribute',F,'target.nonce === nonce',"target.getAttribute('nonce') === nonce"),
('has-any-nonce',F,'target.nonce === nonce','target.nonce'),
('dom-ready',F,"addEventListener('load'","addEventListener('DOMContentLoaded'"),
('local-storage',F,'sessionStorage','localStorage'),
('load-regardless',F,"if (sentWithDocument) addEventListener('load', () => reloadOnce(target.src));","if (sentWithDocument) setTimeout(() => reloadOnce(target.src));"),
('get-only-global',F,'if (sessionStorage.getItem(reloadedKey)) return;','if (sessionStorage.length) return;'),
('after-public-config',R,'RESTORED_DOCUMENT_SCRIPT + RELOAD_ON_MISSING_ENTRY_SCRIPT + publicConfigScript({ bffUrl: publicBffUrl() })','RESTORED_DOCUMENT_SCRIPT + publicConfigScript({ bffUrl: publicBffUrl() }) + RELOAD_ON_MISSING_ENTRY_SCRIPT'),
('root-without-nonce',R,'          nonce={getCspNonce()}\n',''),
]
UNIT="cd apps/web && vitest run src/app/reload-on-missing-entry.test.ts"
CHROME="bun test ./scripts/signed-in-screens.test.ts -t '진입 스크립트를|두 스크립트는'"
for n,f,a,b in M:
    src=open(f).read()
    if a not in src: print('## NOT FOUND',n); continue
    open(f,'w').write(src.replace(a,b))
    for k,c in (('unit',UNIT),('chrome',CHROME)):
        if k=='chrome' and n in('unchanged','dom-ready','local-storage','load-regardless'): 
            if n!='unchanged': continue
        r=subprocess.run(['bash','-c',c],capture_output=True,text=True); o=r.stdout+r.stderr
        bad=sorted({l.strip()[:140] for l in o.splitlines() if ' FAIL ' in l or '(fail)' in l})
        print('##',k,'caught' if r.returncode else 'PASSED',n,len(bad),' // '.join(bad),flush=True)
        if n=='unchanged' and r.returncode: print(o[-3000:])
    open(f,'w').write(src)
