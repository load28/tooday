import { afterAll, describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { IConfiguration } from 'dependency-cruiser';

const repo = join(import.meta.dir, '..');
const { default: config }: { default: IConfiguration } = await import(join(repo, '.dependency-cruiser.cjs'));
const workDir = mkdtempSync(join(tmpdir(), 'lint-deps-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const WEB = 'apps/web/src';
const BFF = 'apps/bff/src';

type Pair = readonly [from: string, to: string];
type RuleCase = { readonly rule: string; readonly forbidden: readonly Pair[]; readonly allowed: readonly Pair[] };

const everyPair = (sources: readonly string[], targets: readonly string[]): Pair[] =>
  sources.flatMap((source) => targets.map((target): Pair => [source, target]));

const ruleCases: readonly RuleCase[] = [
  {
    rule: 'web-features-no-server-cache-internals',
    forbidden: everyPair(
      [`${WEB}/features/today`],
      [
        ...['server-cache', 'task-sync', 'source-rows', 'cache-session', 'commands', 'ports', 'scope', 'queries', 'summaries'],
        ...['session-query', 'session-view', 'hydration'],
      ].map((name) => `${WEB}/entities/task/${name}`),
    ),
    allowed: [
      [`${WEB}/features/today`, `${WEB}/entities/task/context`],
      [`${WEB}/routes/_app`, `${WEB}/entities/task/server-cache`],
      [WEB, `${WEB}/entities/task/cache-session`],
    ],
  },
  {
    rule: 'web-ui-no-query-or-transport',
    forbidden: everyPair(
      [`${WEB}/features/today`],
      [
        '@tanstack/react-query',
        '@tanstack/query-core',
        '@tanstack/query-db-collection',
        '@tanstack/react-router-ssr-query',
        '@trpc/client',
        '@trpc/tanstack-react-query',
      ],
    ),
    allowed: [
      [`${WEB}/features/today`, '@tanstack/react-router'],
      [`${WEB}/features/today`, '@tanstack/react-db'],
      [`${WEB}/entities/task`, '@tanstack/react-query'],
      [`${WEB}/app`, '@trpc/client'],
    ],
  },
  {
    rule: 'web-app-only-from-assembly',
    forbidden: everyPair(
      ['features/today', 'entities/task', 'shared', 'shared/ui', 'styles', 'widgets', 'app-tools'].map((dir) => `${WEB}/${dir}`),
      [`${WEB}/app/trpc`, `${WEB}/app/session-cookies`],
    ),
    allowed: everyPair([WEB, `${WEB}/routes/_app`, `${WEB}/app`], [`${WEB}/app/trpc`]),
  },
  {
    rule: 'web-framer-motion-only-in-press-button',
    forbidden: everyPair(
      [WEB, ...['features/today', 'entities/task', 'routes/_app', 'app', 'shared', 'shared/ui'].map((dir) => `${WEB}/${dir}`)],
      ['framer-motion/dom'],
    ),
    allowed: everyPair([`${WEB}/features/today`, `${WEB}/shared/ui`], [`${WEB}/shared/ui/press-button`]),
  },
  {
    rule: 'web-ark-field-only-in-shared-ui',
    forbidden: everyPair(
      [WEB, ...['features/auth', 'features/today', 'entities/task', 'shared', 'shared/ui'].map((dir) => `${WEB}/${dir}`)],
      ['@ark-ui/react/field', '@ark-ui/react'],
    ),
    allowed: [
      [`${WEB}/features/today`, '@ark-ui/react/toggle-group'],
      [`${WEB}/shared/ui`, '@ark-ui/react/dialog'],
      [`${WEB}/shared/ui`, `${WEB}/shared/ui/field`],
    ],
  },
  {
    rule: 'web-framer-motion-only-dom-entry',
    forbidden: everyPair(
      [WEB, `${WEB}/features/today`, `${WEB}/shared/ui`],
      ['framer-motion', 'framer-motion/m', 'framer-motion/client', 'framer-motion/dom/mini'],
    ),
    allowed: [[`${WEB}/shared/ui`, `${WEB}/shared/ui/press-button`]],
  },
  {
    rule: 'shared-cannot-import-apps',
    forbidden: everyPair(['packages/shared/src'], [`${BFF}/app`, `${WEB}/app/trpc`]),
    allowed: [[`${WEB}/features/today`, '@tooday/shared']],
  },
  {
    rule: 'bff-cannot-import-web',
    forbidden: everyPair([BFF, `${BFF}/modules/task`], [`${WEB}/shared/time`]),
    allowed: [[BFF, '@tooday/shared']],
  },
  {
    rule: 'web-only-bff-entry',
    forbidden: everyPair(
      [`${WEB}/app`, `${WEB}/routes/_app`, `${WEB}/features/today`],
      [`${BFF}/app`, `${BFF}/modules/task/router`],
    ),
    allowed: [[`${WEB}/app`, '@tooday/bff']],
  },
  {
    rule: 'bff-no-cross-module',
    forbidden: everyPair([`${BFF}/modules/task`, `${BFF}/modules/task/adapters`], [`${BFF}/modules/auth/ports`]),
    allowed: [
      [`${BFF}/modules/task/adapters`, `${BFF}/modules/task/ports`],
      [`${BFF}/modules/task`, `${BFF}/platform/errors`],
      ...everyPair([BFF, `${BFF}/trpc`], [`${BFF}/modules/auth/ports`]),
    ],
  },
  {
    rule: 'bff-platform-no-modules',
    forbidden: everyPair([`${BFF}/platform`, `${BFF}/platform/db`], [`${BFF}/modules/auth/ports`]),
    allowed: [[`${BFF}/platform/db`, `${BFF}/platform/errors`]],
  },
  {
    rule: 'web-no-cross-feature',
    forbidden: everyPair([`${WEB}/features/today`, `${WEB}/features/today/parts`], [`${WEB}/features/tasks/draft`]),
    allowed: everyPair([`${WEB}/features/tasks`, `${WEB}/routes/_app`], [`${WEB}/features/tasks/draft`]),
  },
  {
    rule: 'web-layer-direction',
    forbidden: everyPair(
      [`${WEB}/shared`, `${WEB}/shared/ui`, `${WEB}/app`],
      [`${WEB}/features/tasks/draft`, `${WEB}/routes/_app/route`, `${WEB}/entities/task/context`],
    ),
    allowed: everyPair([`${WEB}/shared/ui`, `${WEB}/app`, `${WEB}/features/today`], [`${WEB}/shared/time`]),
  },
  {
    rule: 'web-entities-direction',
    forbidden: everyPair([`${WEB}/entities/task`], [`${WEB}/features/tasks/draft`, `${WEB}/routes/_app/route`]),
    allowed: [[`${WEB}/entities/task`, `${WEB}/shared/time`]],
  },
  {
    rule: 'web-no-cross-entity',
    forbidden: everyPair([`${WEB}/entities/task`, `${WEB}/entities/task/parts`], [`${WEB}/entities/auth/context`]),
    allowed: [[`${WEB}/entities/auth`, `${WEB}/entities/auth/context`]],
  },
  {
    rule: 'web-features-no-routes',
    forbidden: [[`${WEB}/features/today`, `${WEB}/routes/_app/route`]],
    allowed: [[`${WEB}/routes/_app/_tabs`, `${WEB}/routes/_app/route`]],
  },
];

const specifierOf = (file: string, to: string): string => {
  if (!/^(apps|packages)\//.test(to)) return to;
  if (file.startsWith(`${WEB}/`) && to.startsWith(`${WEB}/`)) return to.replace(WEB, '@');
  if (file.startsWith(`${BFF}/`) && to.startsWith(`${BFF}/`)) return to.replace(BFF, '#bff');
  return relative(dirname(file), to);
};

type Files = Readonly<Record<string, string>>;

const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const lint = (files: Files) => {
  const root = mkdtempSync(join(workDir, 'repo-'));
  const at = (path: string): string => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    return join(root, path);
  };
  const copied = [
    ...['.dependency-cruiser.cjs', 'package.json', 'tsconfig.base.json', 'scripts/lint-deps.mjs'],
    ...['apps/web', 'apps/bff', 'packages/shared'].flatMap((target) => [`${target}/package.json`, `${target}/tsconfig.json`]),
  ];
  for (const file of copied) copyFileSync(join(repo, file), at(file));
  const libraries = [
    'node_modules/dependency-cruiser',
    ...['@ark-ui', '@tanstack', '@trpc', 'framer-motion'].map((library) => `apps/web/node_modules/${library}`),
  ];
  for (const library of libraries) symlinkSync(join(repo, library), at(library));
  symlinkSync(join(root, 'apps/bff'), at('apps/web/node_modules/@tooday/bff'));
  for (const app of ['web', 'bff']) symlinkSync(join(root, 'packages/shared'), at(`apps/${app}/node_modules/@tooday/shared`));
  const entries: Files = { [`${BFF}/contract.ts`]: 'export {};\n', 'packages/shared/src/index.ts': 'export {};\n' };
  for (const [file, content] of Object.entries({ ...entries, ...files })) writeFileSync(at(file), content);

  execFileSync('git', ['init', '--quiet'], { cwd: root, env });
  execFileSync('git', ['commit', '--quiet', '--allow-empty', '--message', 'empty'], { cwd: root, env });
  const { exitCode, stdout } = Bun.spawnSync(['node', 'scripts/lint-deps.mjs'], { cwd: root, env, stderr: 'inherit' });
  const errorLines = stdout.toString().matchAll(/^\s*error (\S+): (\S+)/gm);
  const violations = [...errorLines].map(([, rule = '', file = '']) => ({ rule, file }));
  const rulesBrokenIn = (path: string): string[] =>
    violations.filter(({ file }) => file.startsWith(path)).map(({ rule }) => rule);
  return { exitCode, violations, rulesBrokenIn };
};

type Import = { readonly file: string; readonly to: string; readonly source: (specifier: string) => string };
const plainImport = (specifier: string): string => `import * as target from '${specifier}';\nexport const used = target;\n`;
const typeImport = (specifier: string): string =>
  `import type * as target from '${specifier}';\nexport type Used = typeof target;\n`;

const treeOf = (imports: readonly Import[]): Files => {
  const targets = imports.map(({ to }) => to).filter((to) => /^(apps|packages)\//.test(to));
  return {
    ...Object.fromEntries(targets.map((to) => [`${to}.ts`, 'export {};\n'])),
    ...Object.fromEntries(imports.map(({ file, to, source }) => [file, source(specifierOf(file, to))])),
  };
};

describe('의존 규칙', () => {
  const probes = [
    { probe: 'ts의 값 import', extension: 'ts', source: plainImport },
    { probe: 'tsx의 타입 import', extension: 'tsx', source: typeImport },
  ];
  const cases = ruleCases
    .flatMap(({ rule, forbidden, allowed }) => [
      ...forbidden.map(([dir, to]) => ({ rule, dir, to, broken: [rule] })),
      ...allowed.map(([dir, to]) => ({ rule, dir, to, broken: [] })),
    ])
    .flatMap((edge) => probes.map((probe) => ({ ...edge, ...probe })))
    .map((edge, index) => ({ ...edge, file: `${edge.dir}/probe-${index}.${edge.extension}` }));
  const { rulesBrokenIn } = lint(treeOf(cases));

  test('모든 규칙에 막을 예가 있다 (순환은 아래에서 따로 본다)', () => {
    const covered = cases.flatMap(({ broken }) => broken);
    expect(new Set(config.forbidden?.map(({ name }) => name))).toEqual(new Set([...covered, 'no-circular']));
  });

  test.each(cases)('$rule: $dir → $to ($probe), 걸리는 규칙 $broken', ({ file, broken }) => {
    expect(rulesBrokenIn(file)).toEqual(broken);
  });
});

describe('import의 모양', () => {
  const to = `${WEB}/routes/_app/route`;
  const shapes = [
    { shape: '동적 import', source: (specifier: string) => `export const load = () => import('${specifier}');\n` },
    { shape: '다시 내보내기', source: (specifier: string) => `export * from '${specifier}';\n` },
    { shape: '상대 경로', source: () => plainImport('../../routes/_app/route') },
  ].map((shape, index) => ({ ...shape, to, file: `${WEB}/features/today/shape-${index}.ts` }));
  const inTest = { file: `${WEB}/features/today/shape.test.ts`, to, source: plainImport };
  const { rulesBrokenIn } = lint(treeOf([...shapes, inTest]));

  test.each(shapes)('$shape: 막는다', ({ file }) => {
    expect(rulesBrokenIn(file)).toEqual(['web-features-no-routes']);
  });

  test('테스트 파일은 보지 않는다', () => {
    expect(rulesBrokenIn(inTest.file)).toEqual([]);
  });
});

describe('press-button.tsx', () => {
  const file = `${WEB}/shared/ui/press-button.tsx`;

  test.each<{ to: string; broken: string[] }>([
    { to: 'framer-motion/dom', broken: [] },
    { to: 'framer-motion', broken: ['web-framer-motion-only-dom-entry'] },
    { to: 'framer-motion/m', broken: ['web-framer-motion-only-dom-entry'] },
  ])('$to, 걸리는 규칙 $broken', ({ to, broken }) => {
    expect(lint({ [file]: plainImport(to) }).rulesBrokenIn(file)).toEqual(broken);
  });
});

describe('Ark의 Field를 쓰는 shared/ui 두 파일', () => {
  const files = [`${WEB}/shared/ui/field.tsx`, `${WEB}/shared/ui/input.tsx`];

  test.each(files)('%s는 @ark-ui/react/field를 가져와도 막지 않는다', (file) => {
    expect(lint({ [file]: plainImport('@ark-ui/react/field') }).rulesBrokenIn(file)).toEqual([]);
  });
});

describe('순환', () => {
  const circles = [
    { where: '두 파일', dir: `${WEB}/shared/two`, names: ['a', 'b'], source: plainImport },
    { where: '세 파일', dir: `${WEB}/shared/three`, names: ['a', 'b', 'c'], source: plainImport },
    { where: '타입만 가져오는 두 파일', dir: `${BFF}/platform/types`, names: ['a', 'b'], source: typeImport },
    { where: '새로 만든 앱', dir: 'apps/new/src', names: ['a', 'b'], source: plainImport },
  ];
  const files = circles.flatMap(({ dir, names, source }) =>
    names.map((name, index) => [`${dir}/${name}.ts`, source(`./${names[(index + 1) % names.length]}`)]),
  );
  const { rulesBrokenIn } = lint({ 'apps/new/tsconfig.json': '{}\n', ...Object.fromEntries(files) });

  test.each(circles)('$where: 순환을 막는다', ({ dir }) => {
    expect(new Set(rulesBrokenIn(`${dir}/`))).toEqual(new Set(['no-circular']));
  });
});

describe('종료 코드', () => {
  const to = `${WEB}/routes/_app/route`;
  const clean = lint({ [`${WEB}/shared/time.ts`]: 'export {};\n' });
  const many = lint(
    treeOf(Array.from({ length: 256 }, (_, index) => ({ file: `${WEB}/features/today/p${index}.ts`, to, source: plainImport }))),
  );
  const inTwoApps = lint(
    treeOf([
      { file: `${BFF}/platform/probe.ts`, to: `${BFF}/modules/auth/ports`, source: plainImport },
      { file: `${WEB}/features/today/probe.ts`, to, source: plainImport },
    ]),
  );

  test('위반이 없으면 성공한다', () => {
    expect(clean.exitCode).toBe(0);
  });

  test('위반이 256개여도 실패한다', () => {
    expect(many.violations).toHaveLength(256);
    expect(many.exitCode).toBe(1);
  });

  test('앞의 앱에 위반이 있어도 뒤의 앱까지 검사한다', () => {
    expect(inTwoApps.violations.map(({ rule }) => rule)).toEqual(['bff-platform-no-modules', 'web-features-no-routes']);
    expect(inTwoApps.exitCode).toBe(1);
  });
});
