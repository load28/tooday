import { createServer } from 'node:http';
createServer((request) => console.log(new Date().toISOString(), request.method, request.url?.split('?')[0])).listen(3902, '127.0.0.1');
