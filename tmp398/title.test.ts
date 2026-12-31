import { test } from 'bun:test';
import { gate, post, press, sees, sql, V, w, waitFor, world, web } from './base.ts';
const INPUT = `document.querySelector('input[aria-label]')`;
const focus = () => waitFor(() => w.page.evaluate(`(() => { const e = ${INPUT}; if (!e || !Object.keys(e).some((k) => k.startsWith('__reactProps'))) throw new Error('none'); e.focus(); e.setSelectionRange(99, 99); })()`));
const typeText = (text: string) => w.page.send('Input.insertText', { text });
const title = async (id: string) => (await sql`select title, version from tasks where id = ${id}`)[0];
const open = async () => { const { ids } = await world(); await press('업무 0'); await sees('이 태스크 삭제'); await Bun.sleep(300); await focus(); return ids[0]!; };
const updates = () => gate.seen.filter((s) => s.path.endsWith('task.update') && s.method === 'POST').length;
const say = async (what: string, id: string, n0: number) => { await Bun.sleep(1500); const { title: t, version } = await title(id); const s = await w.page.read(); const seen = s.seen.slice(-6).map((x: string) => (/업무 0\S*/.exec(x)?.[0] ?? '-') + (x.includes('이 태스크 삭제') ? '(상세)' : '(목록)')); console.log(`M|${V} ${what}: DB "${t}" (version ${version}), 저장 요청 ${updates() - n0}, 화면 ${s.path}, 본 차례 ${seen.join(' → ')}`); };
const mouseBack = async () => { const r = (await w.page.evaluate(`(() => { const b = document.querySelector('button').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`)) as number[]; for (const type of ['mousePressed', 'mouseReleased']) await w.page.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 }); };
const T = 60_000;
test('back', async () => { for (let i = 0; i < 3; i += 1) { const id = await open(); const n = updates(); await typeText('X'); await w.page.back(); await say('고친 채 기기의 뒤로 가기', id, n); } }, T);
test('ime', async () => { const id = await open(); const n = updates(); await w.page.send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 }); await w.page.back(); await say('한글을 조합하다 기기의 뒤로 가기', id, n); }, T);
test('plain', async () => { const id = await open(); const n = updates(); await w.page.back(); await say('손대지 않고 기기의 뒤로 가기', id, n); }, T);
test('mouse', async () => { const id = await open(); const n = updates(); await typeText('X'); await mouseBack(); await say('고친 채 화면의 뒤로 단추', id, n); }, T);
test('other', async () => { const id = await open(); const n = updates(); await typeText('X'); await post('task.update', { id, patch: { title: '남의 제목' } }); await Bun.sleep(700); await w.page.back(); await say('고친 채, 남이 바꾼 뒤 기기의 뒤로 가기(남의 요청 1 포함)', id, n); }, T);
test('del', async () => { const id = await open(); const n = updates(); await typeText('X'); await post('task.delete', { id }); await Bun.sleep(1000); await w.page.back(); await say('고친 채, 남이 지운 뒤 기기의 뒤로 가기', id, n); }, T);
test('down', async () => { const id = await open(); const n = updates(); await typeText('X'); gate.api = 'down'; await w.page.back(); await Bun.sleep(1500); gate.api = 'pass'; await say('고친 채, BFF가 503일 때 기기의 뒤로 가기', id, n); }, T);
test('reload', async () => { const id = await open(); const n = updates(); await typeText('X'); await w.page.evaluate(`{ setTimeout(() => location.reload()) }`); await say('고친 채 새로 고침', id, n); }, T);
test('leaveapp', async () => { const id = await open(); const n = updates(); await typeText('X'); await w.page.open(`${web}/robots.txt`); await Bun.sleep(1200); const { title: t } = await title(id); console.log(`M|${V} 고친 채 다른 문서로: DB "${t}", 저장 요청 ${updates() - n}`); }, T);

test('instant', async () => { for (let i = 0; i < 3; i += 1) { const id = await open(); const n = updates(); await typeText('X'); await w.page.evaluate(`{ setTimeout(() => { ${INPUT}.blur(); history.back(); }); }`); await say('칸을 나가는 그 자리에서 뒤로 가기', id, n); } }, T);
test('gone', async () => { const id = await open(); const n = updates(); await typeText('X'); await press('이 태스크 삭제'); await Bun.sleep(1500); const s = await w.page.read(); console.log(`M|${V} 고친 채 스크립트로 삭제 단추: 저장 요청 ${updates() - n}, 남은 행 ${(await sql`select count(*)::int n from tasks where id = ${id} and deleted_at is null`.catch((e: Error) => [{ n: e.message }]))[0].n}, 화면 ${s.path}, 오류 ${JSON.stringify(s.errors)}`); }, T);

test('session logout', async () => { const id = await open(); const n = updates(); await typeText('X'); await post('auth.logout', {}); const from = gate.seen.length; await w.page.back(); await say('고친 채, 다른 탭에서 로그아웃한 뒤 기기의 뒤로 가기', id, n); console.log(`M|${V}   그 뒤 요청 ${gate.seen.slice(from).filter((s) => s.side === 'api' && s.method === 'POST').map((s) => s.path.split('/').at(-1)).join(', ')}`); }, T);
test('session switch', async () => { const id = await open(); const n = updates(); await typeText('X'); await post('auth.signup', { email: `${crypto.randomUUID()}@tooday.app`, password: crypto.randomUUID(), name: '둘' }); await w.page.back(); await say('고친 채, 다른 탭에서 다른 계정으로 들어온 뒤 기기의 뒤로 가기', id, n); }, T);
