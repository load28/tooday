R = 'apps/web/src/routes/'
def route(name, body, extra=''):
    open(f'{R}{name}.tsx', 'w').write("import { createFileRoute } from '@tanstack/react-router';\n" + extra + f"export const Route = createFileRoute('/{name}')({{\n{body}\n  component: () => null,\n}});\n")
route('p-plain', "  loader: () => { throw new Error('plain'); },")
route('p-getter', "  loader: () => { throw Object.defineProperty(new Error('getter'), 'stack', { get() { throw new Error('x'); } }); },")
route('p-stackbig', "  loader: () => { throw Object.assign(new Error('stackbig'), { stack: 1n }); },")
route('p-stackloop', "  loader: () => { const loop: Record<string, unknown> = {}; loop.self = loop; throw Object.assign(new Error('stackloop'), { stack: loop }); },")
route('p-namebig', "  loader: () => { throw new Error('namebig', { cause: Object.assign(new Error('c'), { name: 1n }) }); },")
route('p-lines', "  loader: () => { throw new Error('a\\n{\"level\":\"error\",\"message\":\"forged\"}\\r\\nb\\u2028c'); },")
route('p-search', "  validateSearch: v.object({ tab: v.picklist(['a', 'b']) }),", "import * as v from 'valibot';\n")
route('p-response', "  loader: () => { throw new Response('MARKBODY', { status: 500, headers: { 'x-a': 'MARKHEAD' } }); },")
route('p-stackarray', "  loader: () => { throw Object.assign(new Error('stackarray'), { stack: ['MARKARRAY'] }); },")
route('p-causeget', "  loader: () => { throw Object.defineProperty(new Error('causeget'), 'cause', { get() { throw new Error('x'); } }); },")
route('p-searchsafe', "  validateSearch: (search) => parseOutput('search', v.object({ tab: v.picklist(['a', 'b']) }), search),", "import * as v from 'valibot';\nimport { parseOutput } from '@/shared/parse-output';\n")
