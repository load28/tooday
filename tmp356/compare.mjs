import {createRequire} from 'module';import fs from 'fs';
const ts=createRequire(import.meta.url)(process.argv[2]);
const D='apps/bff/src/modules/task/adapters/';
const tests='create projects tasks sync-reader sql/create-row sql/tasks sql/same-seq-page'.split(' ').map(f=>D+f+'.test.ts');
const files=[...tests,D+'stores.fixture.ts'];
const parse=t=>ts.createSourceFile('x.ts',t,ts.ScriptTarget.Latest,true);
function tokens(text){const sf=parse(text),o=[];const w=n=>{const k=n.getChildren(sf);if(!k.length){for(const r of ts.getLeadingCommentRanges(text,n.pos)??[])o.push(text.slice(r.pos,r.end));const t=n.getText(sf);if([')',']','}'].includes(t)&&o.at(-1)===',')o.pop();if(t&&t!=='export')o.push(t);for(const r of ts.getTrailingCommentRanges(text,n.end)??[])o.push(text.slice(r.pos,r.end))}else k.forEach(w)};w(sf);return o.join(' ')}
function collect(text,file){const sf=parse(text),out=[];const visit=(ss,chain)=>{for(const s of ss){if(ts.isImportDeclaration(s))continue;
 if(ts.isForOfStatement(s)){visit(s.statement.statements,chain);continue}
 const h=ts.isExpressionStatement(s)&&ts.isCallExpression(s.expression)?s.expression:null;const c=h?.expression.getText(sf)??'';
 if(h&&c.startsWith('describe')){const t=`${c}(${h.arguments[0].getText(sf)})`;visit(h.arguments[1].body.statements,[...chain,t]);continue}
 out.push({file,chain:chain.join(' > '),kind:/^it\b/.test(c)?'it':'other',key:tokens(text.slice(s.getFullStart(),s.end)),name:text.slice(s.getStart(sf),s.end).split('\n')[0].slice(0,90)})}};visit(sf.statements,[]);return out}
const old=collect(fs.readFileSync('/tmp/old.ts','utf8'),'old');const texts=files.map(f=>[f,fs.readFileSync(f,'utf8')]);const nw=texts.flatMap(([f,t])=>collect(t,f.replace(D,'')));
const diff=(a,b)=>{const r=b.map(x=>x.key);return a.filter(x=>{const i=r.indexOf(x.key);if(i<0)return true;r.splice(i,1);return false})};
for(const k of ['it','other']){const a=old.filter(x=>x.kind===k),b=nw.filter(x=>x.kind===k);console.log(`## ${k} old=${a.length} new=${b.length}`);console.log(' only old:',diff(a,b).map(x=>x.name));console.log(' only new:',diff(b,a).map(x=>x.file+': '+x.name))}
const last=s=>s.split(' > ').at(-1);
console.log('## inner describe moved');for(const o of old.filter(x=>x.kind==='it')){const n=nw.find(x=>x.key===o.key);const oc=o.chain.replace(/^describe\(`task 스토어[^`]*`\)( > )?/,''),nc=n.chain.replace(/^describe\.each\(IMPLEMENTATIONS\)\('[^']*'\)( > )?/,'');if(oc!==nc)console.log(o.name,'|',oc,'|',nc)}
const com=t=>{const s=new Set();const sf=parse(t);const w=n=>{for(const r of [...(ts.getLeadingCommentRanges(t,n.pos)??[]),...(ts.getTrailingCommentRanges(t,n.end)??[])])s.add(r.pos+':'+t.slice(r.pos,r.end));n.getChildren(sf).forEach(w)};w(sf);return [...s].map(x=>x.replace(/^\d+:/,'')).sort()};
const oc=com(fs.readFileSync('/tmp/old.ts','utf8')),nc=texts.flatMap(([,t])=>com(t)).sort();console.log('## comments',oc.length,nc.length,'same',JSON.stringify(oc)===JSON.stringify(nc));
const fx=texts.at(-1)[1];for(const m of fx.matchAll(/^export (?:const|interface|type|function) (\w+)/gm)){const u=texts.slice(0,-1).filter(([,t])=>new RegExp(`\\b${m[1]}\\b`).test(t)).map(([f])=>f.replace(D,''));console.log('use',m[1],u.length,u.join(' '))}
