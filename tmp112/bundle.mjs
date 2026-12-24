import {readdirSync,readFileSync,statSync} from 'node:fs';import {gzipSync,brotliCompressSync} from 'node:zlib';
const dir='apps/web/.output/public/assets';const A='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';const T=Object.fromEntries([...A].map((c,i)=>[c,i]));
function* segs(l){for(const s of l.split(',')){if(!s)continue;const o=[];let v=0,sh=0;for(const c of s){const d=T[c];v|=(d&31)<<sh;if(d&32)sh+=5;else{o.push(v&1?-(v>>1):v>>1);v=0;sh=0}}yield o}}
const pkg=s=>{const m=s.split('node_modules/').pop();if(s.includes('node_modules/')){const p=m.split('/');return p[0].startsWith('@')?p[0]+'/'+p[1]:p[0]}const k=s.match(/(apps\/web\/src|src|packages\/[^/]+)\/([^/]+)/);return 'own:'+(k?k[1].replace('apps/web/','')+'/'+k[2]:s)};
const files=readdirSync(dir).filter(f=>f.endsWith('.js')).map(f=>({f,n:statSync(dir+'/'+f).size})).sort((a,b)=>b.n-a.n);
for(const {f,n} of files){const code=readFileSync(dir+'/'+f);console.log('## file',f,n,'gz',gzipSync(code).length,'br',brotliCompressSync(code).length)}
const top=+(process.argv[2]??1);
for(const {f} of files.slice(0,top)){const code=readFileSync(dir+'/'+f,'utf8').split('\n');let map;try{map=JSON.parse(readFileSync(dir+'/'+f+'.map','utf8'))}catch{console.log('no map',f);continue}
const by={},bf={};let si=0;map.mappings.split(';').forEach((l,i)=>{let col=0,prev=null;for(const o of segs(l)){const c=col+o[0];if(prev!==null){by[prev]=(by[prev]??0)+c-col}col=c;if(o.length>1)si+=o[1];prev=o.length>1?map.sources[si]:null}if(prev!==null)by[prev]=(by[prev]??0)+(code[i]?.length??0)-col});
for(const [s,n] of Object.entries(by)){const p=pkg(s);bf[p]=(bf[p]??0)+n}
console.log('== '+f);for(const [p,n] of Object.entries(bf).sort((a,b)=>b[1]-a[1]).slice(0,60))console.log(String(n).padStart(8),p);
console.log('-- files');for(const [p,n] of Object.entries(by).sort((a,b)=>b[1]-a[1]).slice(0,70))console.log(String(n).padStart(8),p.replace(/^(\.\.\/)+/,'').replace(/node_modules\/\.bun\/[^/]+\/node_modules\//,''))}
