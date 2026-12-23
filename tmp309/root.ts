import { openChrome } from './chrome';
const [web = '', api = ''] = process.argv.slice(2);
const chrome = await openChrome([web, api]); const t = await chrome.tab();
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const time = async (path: string, want: string) => { const at: number[] = []; for (let i = 0; i < 7; i++) { await t.go(web + path, 700); const s = (await t.seen()).find((x) => x.t.includes(want) || x.t.startsWith(want)); at.push(s?.at ?? -1); } return `${path} "${want}" 가운데 ${median([...at])}ms ${at.join(',')}`; };
console.log('손님', await time('/', 'TooDay 로그인')); console.log('손님', await time('/today', 'TooDay 로그인'));
await t.go(`${web}/login`); console.log(await t.call(api, 'auth.signup', { email: `r${Date.now()}@tooday.app`, name: '가', password: crypto.randomUUID() }));
console.log('로그인', await time('/', '오늘')); console.log('로그인', await time('/today', '오늘'));
chrome.close(); process.exit(0);
