import {readdirSync,readFileSync,statSync,existsSync} from 'node:fs';import {gzipSync,brotliCompressSync} from 'node:zlib';
const R={};for(const b of ['main','T352']){const d=`/tmp/out-${b}/public/assets`;const f=readdirSync(d);const js=f.filter(x=>x.endsWith('.js'));const css=f.filter(x=>x.endsWith('.css'));
const s=js.map(x=>{const c=readFileSync(d+'/'+x);return{x:x.replace(/-[\w-]{8}\.js$/,'.js'),n:c.length,gz:gzipSync(c,{level:9}).length,br:statSync(d+'/'+x+'.br',{throwIfNoEntry:false})?.size??brotliCompressSync(c).length,t:c.toString()}});
const sum=k=>s.reduce((a,b)=>a+b[k],0);console.log(`## ${b} JS 파일 ${js.length} 합 ${sum('n')} gz ${sum('gz')} br ${sum('br')} | CSS ${css.map(x=>statSync(d+'/'+x).size)} | 전체 파일 ${f.length}`);
const all=s.map(x=>x.t).join('\n');for(const w of ['layoutDependency','dragConstraints','dragElastic','whileDrag','projectionTransition','getSnapshotBeforeUpdate','whileTap','stiffness','AnimatePresence','layoutScroll'])console.log('  ',w,(all.match(new RegExp(w,'g'))??[]).length);
R[b]=Object.fromEntries(s.map(x=>[x.x,x]))}
for(const k of new Set([...Object.keys(R.main),...Object.keys(R.T352)])){const a=R.main[k],c=R.T352[k];if(a?.n!==c?.n)console.log('  달라진 파일',k,a?.n,'→',c?.n,'br',a?.br,'→',c?.br)}
