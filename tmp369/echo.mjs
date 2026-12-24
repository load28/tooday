import { createServer } from 'node:http';
createServer((q, r) => { console.log('## 받음', q.url.split('?')[0], JSON.stringify(q.headers)); r.writeHead(200, {'content-type':'application/json'}); r.end('{"result":{"data":{"user":null}}}'); }).listen(4999);
