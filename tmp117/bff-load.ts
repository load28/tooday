import { gunzipSync } from 'bun';
const base='http://localhost:3002/trpc/';
const post=async(p:string,b:object,h={})=>{const r=await fetch(base+p,{method:'POST',headers:{'content-type':'application/json','x-client':'native',...h},body:JSON.stringify(b)});if(!r.ok)throw new Error(p+r.status+await r.text());return (await r.json()).result.data};
const titles=['회의 준비','디자인 리뷰 정리','운동','장보기','분기 보고서 초안 쓰기','코드 리뷰','치과 예약 확인'];
const pg=new Bun.SQL(process.env.PG_TEST_URL!);
for(const n of [10,40,200,1000]){
  const {accessToken,user}=await post('auth.signup',{email:`u${n}-${Date.now()}@tooday.app`,password:'tooday-pass-123',name:'가'});
  const auth={authorization:`Bearer ${accessToken}`};
  const ps:string[]=[];for(let i=0;i<8;i++)ps.push((await post('task.createProject',{name:'프로젝트'+i,color:'blue'},auth)).project.id);
  for(let i=0;i<n;i++)await pg`insert into tasks(id,user_id,project_id,title,date,start_at,duration_min,status,position,sync_seq) values(${crypto.randomUUID()},${user.id},${i%10<7?ps[i%8]:null},${titles[i%7]+' '+(i*37%100)},${'2026-12-'+String(1+i%28).padStart(2,'0')},${String(8+i%12).padStart(2,'0')+':00'},30,${['todo','doing','done'][i%3]},'a0',${9+i})`;
  const url=base+'task.snapshot?input='+encodeURIComponent(JSON.stringify({kind:'range',from:'2026-12-01',to:'2026-12-31'}));
  for(const enc of ['identity','gzip','identity','gzip']){
    const get=async()=>{const t=performance.now();const r=await fetch(url,{headers:{...auth,'accept-encoding':enc},decompress:false});const b=await r.arrayBuffer();if(!r.ok)throw new Error(String(r.status));return [performance.now()-t,b.byteLength] as const};
    for(let i=0;i<50;i++)await get();
    const one:number[]=[];let size=0;for(let i=0;i<200;i++){const [t,s]=await get();one.push(t);size=s}
    one.sort((a,b)=>a-b);const t0=performance.now();let k=0;await Promise.all(Array.from({length:4},async()=>{while(k++<400)await get()}));const rps=400/((performance.now()-t0)/1000);
    console.log(`## ${n}개 ${enc}: ${size}바이트, 한 번 ${one[100]!.toFixed(2)}ms (p95 ${one[190]!.toFixed(2)}), 넷이 함께 ${rps.toFixed(0)}/초`);
  }
}
process.exit(0);
