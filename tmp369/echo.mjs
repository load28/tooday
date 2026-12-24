import { createServer } from 'node:http';
const no = '{"error":{"message":"no","code":-32001,"data":{"code":"UNAUTHORIZED","httpStatus":401}}}';
createServer((q, r) => { console.log('## 받음', q.method, q.url.split('?')[0], 'cookie=' + (q.headers.cookie ?? '없음'), 'xff=' + (q.headers['x-forwarded-for'] ?? '없음')); r.writeHead(401, {'content-type':'application/json'}); r.end(no); }).listen(4999);
