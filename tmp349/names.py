import sys,re,xml.etree.ElementTree as E
from collections import Counter
def names(p): return [t.get('name') for t in E.parse(p).getroot().iter('testcase')]
def skipped(p): return sum(1 for t in E.parse(p).getroot().iter('testcase') if t.find('skipped') is not None)
a=[n for p in sys.argv[1].split(',') for n in names(p)];b=[n for p in sys.argv[2].split(',') for n in names(p)]
A,B=Counter(a),Counter(b)
print('## names',len(a),len(b),'same',A==B,'only old',list((A-B).elements()),'only new',list((B-A).elements()),'skipped',[sum(map(skipped,x.split(','))) for x in sys.argv[1:3]])
