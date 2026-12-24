import json,sys,os
d=json.load(open(sys.argv[1])); L=[]
for f in d['testResults']:
    n=os.path.relpath(f['name'])
    if not f['assertionResults'] and f['status']!='passed': L.append((n,'<file>','failed'))
    L+=[(n,a['fullName'],a['status']) for a in f['assertionResults']]
if len(sys.argv)>3: print('\n'.join(sorted(f'{a}\t{b}\t{c}' for a,b,c in L)))
else:
    bad=[x for x in L if x[2]=='failed']
    print(f"RESULT {sys.argv[2]}: {'KILLED' if bad else 'SURVIVED'} total={len(L)} failed={len(bad)}")
    for a,b,_ in bad[:4]: print('   ',a,'|',b)
