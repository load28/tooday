import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fields, readResources } from './rendered-manifest.ts';

const workDir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
afterAll(() => rmSync(workDir, { recursive: true, force: true }));

const [workflow = {}] = readResources(join(import.meta.dir, '../../.github/workflows/secrets.yml'));
const job = fields(fields(workflow.jobs)?.secrets) ?? {};
const steps = Array.isArray(job.steps) ? job.steps.map((step) => fields(step) ?? {}) : [];
const stepNamed = (stepName: string) => steps.find(({ name }) => name === stepName) ?? {};
const lineScanStep = stepNamed('Scan for secrets');
const objectScanStep = stepNamed('Scan commit and tag objects for secrets');

const env = {
  PATH: process.env.PATH,
  TMPDIR: workDir,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

const gitIn =
  (dir: string) =>
  (...args: readonly string[]): string => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(['git', ...args], { cwd: dir, env });
    if (exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${stderr.toString()}`);
    return stdout.toString().trim();
  };

type Change = (dir: string) => void;
const remove =
  (file: string): Change =>
  (dir) =>
    rmSync(join(dir, file), { force: true });
const write =
  (file: string, content: string | Uint8Array): Change =>
  (dir) => {
    remove(file)(dir);
    writeFileSync(join(dir, file), content);
  };
const link =
  (file: string, target: string): Change =>
  (dir) =>
    symlinkSync(target, join(dir, file));
const all =
  (...changes: readonly Change[]): Change =>
  (dir) => {
    for (const change of changes) change(dir);
  };

const mergeOfThreeParents: Change = (dir) => {
  const git = gitIn(dir);
  const parents = ['left', 'right'].map((message) => git('commit-tree', '-p', 'HEAD', '-m', message, 'HEAD^{tree}'));
  git('merge', '--quiet', '--no-ff', '--no-commit', ...parents);
};

type Commit = { readonly change: Change; readonly message: string; readonly author: string };
const changing = (change: Change): Commit => ({ change, message: 'change', author: 'test' });
const saying = (message: string): Commit => ({ ...changing(all()), message });
const authoredBy = (author: string): Commit => ({ ...changing(all()), author });

type Place = 'main' | 'other' | 'tag' | 'work' | 'merge';

const startMerge = (dir: string, branch: string): void => {
  Bun.spawnSync(['git', 'merge', '--quiet', '--no-commit', branch], { cwd: dir, env });
  gitIn(dir)('rev-parse', '--verify', 'MERGE_HEAD');
};

const createOrigin = (place: Place, commits: readonly Commit[]): string => {
  const dir = mkdtempSync(join(workDir, 'origin-'));
  const git = gitIn(dir);
  const commit = ({ change, message, author }: Commit): void => {
    change(dir);
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '--author', `${author} <test@example.com>`, '--message', message);
  };
  const commitChangesOf = (current: Place): void => {
    if (current === place) commits.forEach(commit);
  };

  git('init', '--quiet', '--initial-branch=main');
  commit(changing(write('existing.txt', 'base\n')));
  commitChangesOf('main');

  git('checkout', '--quiet', '-b', 'other');
  commit(changing(write('other.txt', 'other\n')));
  commitChangesOf('other');

  git('checkout', '--quiet', '--detach', 'main');
  commit(changing(write('tag.txt', 'tag\n')));
  commitChangesOf('tag');
  git('tag', 'v1');

  git('checkout', '--quiet', '-b', 'work', 'main');
  commit(changing(all(write('work.txt', 'work\n'), write('conflict.txt', 'work\n'))));
  commitChangesOf('work');

  git('checkout', '--quiet', 'main');
  commit(changing(all(write('main.txt', 'main\n'), write('conflict.txt', 'main\n'))));

  git('checkout', '--quiet', 'work');
  startMerge(dir, 'main');
  const [mergeCommit = changing(all()), ...commitsAfterMerge] = place === 'merge' ? commits : [];
  commit({ ...mergeCommit, change: all(write('conflict.txt', 'resolved\n'), mergeCommit.change) });
  commitsAfterMerge.forEach(commit);

  git('checkout', '--quiet', '--detach', 'main');
  git('merge', '--quiet', '--no-ff', '--no-edit', 'work');
  git('update-ref', 'refs/pull/1/merge', 'HEAD');
  return dir;
};

const checkouts = {
  push: { refspecs: [], target: ['-B', 'work', 'refs/remotes/origin/work'] },
  pull_request: { refspecs: ['+refs/pull/1/merge:refs/remotes/pull/1/merge'], target: ['refs/remotes/pull/1/merge'] },
} as const;
type Event = keyof typeof checkouts;

const checkOut = (origin: string, event: Event) => {
  const { refspecs, target } = checkouts[event];
  const dir = mkdtempSync(join(workDir, 'checkout-'));
  const git = gitIn(dir);
  git('init', '--quiet');
  git('remote', 'add', 'origin', origin);
  git('fetch', '--quiet', 'origin', '+refs/heads/*:refs/remotes/origin/*', '+refs/tags/*:refs/tags/*', ...refspecs);
  git('checkout', '--quiet', ...target);
  return { dir, commit: git('rev-parse', 'HEAD') };
};

const scanWith =
  (step: Record<string, unknown>) =>
  (dir: string, range: string, path = env.PATH) => {
    const command = ['bash', '--noprofile', '--norc', '-eo', 'pipefail', '-c', String(step.run)];
    const { exitCode, stdout, stderr } = Bun.spawnSync(command, {
      cwd: dir,
      env: { ...env, PATH: path, SCAN_RANGE: range },
    });
    return { exitCode, output: `${stdout.toString()}${stderr.toString()}` };
  };
const scan = scanWith(lineScanStep);
const scanObjects = scanWith(objectScanStep);

const fakeSecret = `ghp_${Array.from({ length: 36 }, (_, index) => ((index * 7) % 36).toString(36)).join('')}`;
const visiblePartOfSecret = fakeSecret.slice(0, 'ghp_'.length + 1);
const leak = write('leak.txt', `${fakeSecret}\n`);
const ignoreLeakOfLastCommit: Change = (dir) =>
  write('.gitleaksignore', `${gitIn(dir)('rev-parse', 'HEAD')}:leak.txt:github-pat:1\n`)(dir);
const everyByte = Uint8Array.from({ length: 256 * 40 }, (_, index) => index % 256);

type History = {
  readonly name: string;
  readonly place: Place;
  readonly changes: readonly Change[];
  readonly leakedFile?: string;
  readonly foundIn: readonly ('commit' | 'all')[];
};
const histories: readonly History[] = [
  { name: '비밀값이 없다', place: 'work', changes: [], foundIn: [] },
  { name: '내 커밋의 새 파일', place: 'work', changes: [leak], foundIn: ['commit', 'all'] },
  {
    name: '내 커밋이 기존 파일에 더한 줄',
    place: 'work',
    changes: [write('existing.txt', `base\n${fakeSecret}\n`)],
    leakedFile: 'existing.txt',
    foundIn: ['commit', 'all'],
  },
  {
    name: '내 브랜치에서 넣었다가 지웠다',
    place: 'work',
    changes: [leak, remove('leak.txt')],
    foundIn: ['commit', 'all'],
  },
  {
    name: '심볼릭 링크를 일반 파일로 바꾸며 넣었다',
    place: 'work',
    changes: [link('leak.txt', 'existing.txt'), leak],
    foundIn: ['commit', 'all'],
  },
  {
    name: '충돌을 풀며 넣었다',
    place: 'merge',
    changes: [write('conflict.txt', `resolved\n${fakeSecret}\n`)],
    leakedFile: 'conflict.txt',
    foundIn: ['commit', 'all'],
  },
  {
    name: '머지하며 충돌이 없는 파일에 넣었다',
    place: 'merge',
    changes: [write('existing.txt', `base\n${fakeSecret}\n`)],
    leakedFile: 'existing.txt',
    foundIn: ['commit', 'all'],
  },
  { name: '머지하며 새 파일로 넣었다', place: 'merge', changes: [leak], foundIn: ['commit', 'all'] },
  {
    name: '머지하며 넣었다가 다음 커밋에서 지웠다',
    place: 'merge',
    changes: [leak, remove('leak.txt')],
    foundIn: ['commit', 'all'],
  },
  {
    name: '넣은 뒤에 .gitattributes가 그 파일의 diff를 껐다',
    place: 'work',
    changes: [leak, write('.gitattributes', '*.txt -diff\n')],
    foundIn: ['commit', 'all'],
  },
  {
    name: 'NUL이 든 파일에 넣었다',
    place: 'work',
    changes: [write('leak.txt', `a\0b\n${fakeSecret}\n`)],
    foundIn: ['commit', 'all'],
  },
  {
    name: '넣은 뒤에 모든 바이트가 든 파일을 더했다',
    place: 'work',
    changes: [leak, write('bytes.dat', everyByte)],
    foundIn: ['commit', 'all'],
  },
  {
    name: 'gitleaks가 건너뛰는 이름으로 넣은 뒤에 이름을 바꿨다',
    place: 'work',
    changes: [write('leak.bin', `${fakeSecret}\n`), all(remove('leak.bin'), leak)],
    foundIn: ['commit', 'all'],
  },
  { name: '예외로 적은 뒤에 main을 머지했다', place: 'work', changes: [leak, ignoreLeakOfLastCommit], foundIn: [] },
  { name: 'main에 이미 있다', place: 'main', changes: [leak], foundIn: ['commit', 'all'] },
  { name: '다른 브랜치에만 있다', place: 'other', changes: [leak], foundIn: ['all'] },
  { name: '태그에만 있다', place: 'tag', changes: [leak], foundIn: ['all'] },
];

describe('Scan for secrets 단계의 명령', () => {
  describe.each(histories)('$name', ({ place, changes, leakedFile = 'leak.txt', foundIn }) => {
    const origin = createOrigin(place, changes.map(changing));
    describe.each(['push', 'pull_request'] as const)('%s', (event) => {
      const { dir, commit } = checkOut(origin, event);
      const ranges = { commit, all: '--all' };
      test.each(['commit', 'all'] as const)('%s', (range) => {
        const found = foundIn.includes(range);
        const { exitCode, output } = scan(dir, ranges[range]);
        expect(output).toMatch(/[1-9]\d* commits scanned/);
        expect(output).not.toContain(visiblePartOfSecret);
        expect(output.includes(leakedFile)).toBe(found);
        expect(exitCode).toBe(found ? 1 : 0);
      });
    });
  });

  test.each(['commit', 'all'] as const)('HEAD라는 파일과 태그가 있어도 찾는다: %s', (range) => {
    const { dir, commit } = checkOut(createOrigin('work', [leak, write('HEAD', 'file\n')].map(changing)), 'push');
    gitIn(dir)('update-ref', 'refs/tags/HEAD', commit);
    const { exitCode, output } = scan(dir, { commit, all: '--all' }[range]);
    expect(output).toContain('leak.txt');
    expect(exitCode).toBe(1);
  });

  test('git log가 실패하면 이유를 찍고 실패한다', () => {
    const { exitCode, output } = scan(checkOut(createOrigin('work', []), 'push').dir, '0'.repeat(40));
    expect(output).toContain('fatal: bad object');
    expect(output).toContain('git log: exit 128');
    expect(output).not.toContain('commits scanned');
    expect(exitCode).toBe(1);
  });

  test.each([
    { when: '이력을 읽을 때', attribute: 'foo!bar', warning: 'foo!bar is not a valid attribute name' },
    { when: '머지를 다시 합칠 때만', attribute: 'conflict-marker-size=abc', warning: "invalid marker-size 'abc'" },
  ])('git log가 경고만 내고 끝나도 이유를 찍고 실패한다: $when', ({ attribute, warning }) => {
    const badAttribute = changing(write('.gitattributes', `*.txt ${attribute}\n`));
    const { dir, commit } = checkOut(createOrigin('work', [badAttribute]), 'push');
    const { exitCode, output } = scan(dir, commit);
    expect(output).toContain(warning);
    expect(output).not.toContain('commits scanned');
    expect(exitCode).toBe(1);
  });

  describe.each([
    { place: 'work', failsIn: ['commit', 'all'] },
    { place: 'other', failsIn: ['all'] },
  ] as const)('부모가 셋인 머지 커밋이 있는 브랜치: $place', ({ place, failsIn }) => {
    const { dir, commit } = checkOut(createOrigin(place, [changing(mergeOfThreeParents)]), 'push');
    const reason = `부모가 셋 이상인 머지 커밋은 검사하지 못한다: ${gitIn(dir)('rev-list', '--min-parents=3', '--all')}`;
    test.each(['commit', 'all'] as const)('%s', (range) => {
      const fails = failsIn.some((failing) => failing === range);
      const { exitCode, output } = scan(dir, { commit, all: '--all' }[range]);
      expect(output).toContain('no leaks found');
      expect(output.includes(reason)).toBe(fails);
      expect(exitCode).toBe(fails ? 1 : 0);
    });
  });

  test('부모가 셋인 머지 커밋이 있어도 비밀값부터 알린다', () => {
    const { dir, commit } = checkOut(createOrigin('work', [leak, mergeOfThreeParents].map(changing)), 'push');
    const { exitCode, output } = scan(dir, commit);
    expect(output).toContain('leak.txt');
    expect(exitCode).toBe(1);
  });

  test('이름을 바꾼 파일이 git의 한도보다 많아도 검사한다', () => {
    const body = 'same line\n'.repeat(20);
    const add = all(write('a.txt', `${body}a\n`), write('b.txt', `${body}b\n`));
    const rename = all(remove('a.txt'), remove('b.txt'), write('c.txt', `${body}c\n`), write('d.txt', `${body}d\n`));
    const { dir, commit } = checkOut(createOrigin('work', [add, rename, leak].map(changing)), 'push');
    gitIn(dir)('config', 'diff.renameLimit', '1');
    const { exitCode, output } = scan(dir, commit);
    expect(output).not.toContain('rename detection was skipped');
    expect(output).toMatch(/[1-9]\d* commits scanned/);
    expect(output).toContain('leak.txt');
    expect(exitCode).toBe(1);
  });
});

const objectFingerprint = (dir: string, revision: string): string => {
  const git = gitIn(dir);
  const object = git('rev-parse', revision);
  const line =
    git('cat-file', '-p', object)
      .split('\n')
      .findIndex((text) => text.includes(fakeSecret)) + 1;
  return `${object}:github-pat:${line}`;
};
const ignoreMessageOfLastCommit: Change = (dir) => write('.gitleaksignore', `${objectFingerprint(dir, 'HEAD')}\n`)(dir);

const bytesOf = (dir: string, objects: readonly string[]): number =>
  objects.reduce((sum, object) => sum + Number(gitIn(dir)('cat-file', '-s', object)), 0);
const pathWith = (command: string, script: string): string => {
  const bin = mkdtempSync(join(workDir, 'bin-'));
  writeFileSync(join(bin, command), `#!/bin/bash\n${script}\nPATH='${env.PATH}' exec ${command} "$@"\n`, { mode: 0o755 });
  return `${bin}:${env.PATH}`;
};

type ObjectHistory = {
  readonly name: string;
  readonly origin: string;
  readonly leakedIn?: string;
  readonly foundIn: readonly ('commit' | 'all')[];
};
const tagSaying = (message: string): string => {
  const origin = createOrigin('tag', []);
  gitIn(origin)('tag', '--annotate', '--message', message, 'v2', 'v1');
  return origin;
};
const objectHistories: readonly ObjectHistory[] = [
  { name: '비밀값이 없다', origin: createOrigin('work', []), foundIn: [] },
  { name: '제목', origin: createOrigin('work', [saying(fakeSecret)]), leakedIn: 'work^', foundIn: ['commit', 'all'] },
  {
    name: '본문',
    origin: createOrigin('work', [saying(`change\n\nbody\n${fakeSecret}`)]),
    leakedIn: 'work^',
    foundIn: ['commit', 'all'],
  },
  {
    name: '압축 파일의 첫 글자로 시작하는 제목',
    origin: createOrigin('work', [saying(`PK\x03\x04 ${fakeSecret}`)]),
    leakedIn: 'work^',
    foundIn: ['commit', 'all'],
  },
  {
    name: '작성자 이름',
    origin: createOrigin('work', [authoredBy(fakeSecret)]),
    leakedIn: 'work^',
    foundIn: ['commit', 'all'],
  },
  {
    name: '머지 커밋의 메시지',
    origin: createOrigin('merge', [saying(fakeSecret)]),
    leakedIn: 'work',
    foundIn: ['commit', 'all'],
  },
  {
    name: 'main에 이미 있는 메시지',
    origin: createOrigin('main', [saying(fakeSecret)]),
    leakedIn: 'main^',
    foundIn: ['commit', 'all'],
  },
  {
    name: '예외로 적은 뒤에 main을 머지했다',
    origin: createOrigin('work', [saying(fakeSecret), changing(ignoreMessageOfLastCommit)]),
    foundIn: [],
  },
  {
    name: '예외로 적은 값을 다른 커밋의 메시지에 또 넣었다',
    origin: createOrigin('work', [saying(fakeSecret), changing(ignoreMessageOfLastCommit), saying(fakeSecret)]),
    leakedIn: 'work^',
    foundIn: ['commit', 'all'],
  },
  {
    name: '다른 브랜치에만 있는 메시지',
    origin: createOrigin('other', [saying(fakeSecret)]),
    leakedIn: 'other',
    foundIn: ['all'],
  },
  { name: '주석 달린 태그의 메시지', origin: tagSaying(fakeSecret), leakedIn: 'v2', foundIn: ['all'] },
  { name: '파일 내용에만 있다', origin: createOrigin('work', [changing(leak)]), foundIn: [] },
];

describe('Scan commit and tag objects for secrets 단계의 명령', () => {
  describe.each(objectHistories)('$name', ({ origin, leakedIn, foundIn }) => {
    describe.each(['push', 'pull_request'] as const)('%s', (event) => {
      const { dir, commit } = checkOut(origin, event);
      const ranges = { commit, all: '--all' };
      test.each(['commit', 'all'] as const)('%s', (range) => {
        const { exitCode, output } = scanObjects(dir, ranges[range]);
        const found = foundIn.includes(range) && leakedIn !== undefined ? [objectFingerprint(origin, leakedIn)] : [];
        expect([...output.matchAll(/^Fingerprint: (.+)$/gm)].map(([, fingerprint]) => fingerprint)).toEqual(found);
        expect(output).not.toContain(visiblePartOfSecret);
        expect(output).toContain(found.length > 0 ? `leaks found: ${found.length}` : 'no leaks found');
        expect(exitCode).toBe(found.length > 0 ? 1 : 0);
      });
    });
  });

  test.each(['commit', 'all'] as const)('범위의 커밋과 태그 객체를 모두, 그것만 읽는다: %s', (range) => {
    const { dir, commit } = checkOut(tagSaying('release'), 'push');
    const git = gitIn(dir);
    const objects = {
      commit: git('rev-list', commit).split('\n'),
      all: [...git('rev-list', '--all').split('\n'), git('rev-parse', 'v2')],
    }[range];
    const { exitCode, output } = scanObjects(dir, { commit, all: '--all' }[range]);
    expect(output).toContain(`scanned ~${bytesOf(dir, objects)} bytes`);
    expect(exitCode).toBe(0);
  });

  test('여러 조각으로 나눠 읽는 긴 메시지도 끝까지 읽는다', () => {
    const { dir, commit } = checkOut(createOrigin('work', [saying('긴 메시지\n'.repeat(8_000))]), 'push');
    const { exitCode, output } = scanObjects(dir, commit);
    expect(output).toContain(`scanned ~${bytesOf(dir, gitIn(dir)('rev-list', commit).split('\n'))} bytes`);
    expect(exitCode).toBe(0);
  });

  test('범위를 읽지 못하면 이유를 찍고 실패한다', () => {
    const { exitCode, output } = scanObjects(checkOut(createOrigin('work', []), 'push').dir, '0'.repeat(40));
    expect(output).toContain('fatal: bad object');
    expect(output).not.toContain('scanned');
    expect(exitCode).toBe(128);
  });

  test('git이 객체를 꺼내지 못하면 실패한다', () => {
    const { dir, commit } = checkOut(createOrigin('work', []), 'push');
    const path = pathWith('git', 'if [ "$1" = cat-file ]; then exit 128; fi');
    const { exitCode, output } = scanObjects(dir, commit, path);
    expect(output).not.toContain('scanned');
    expect(exitCode).toBe(128);
  });

  test('gitleaks가 객체 하나를 읽지 않고 0으로 끝나도 실패한다', () => {
    const { dir, commit } = checkOut(createOrigin('work', []), 'push');
    const { exitCode, output } = scanObjects(dir, commit, pathWith('gitleaks', 'rm "$(ls | head -n 1)"'));
    expect(output).toContain('no leaks found');
    expect(output).toContain('다 읽지 않았다');
    expect(exitCode).toBe(1);
  });
});

describe('CI 연결', () => {
  test('모든 push와 PR, 매주, 수동으로 돈다', () => {
    expect(workflow.on).toEqual({
      push: null,
      pull_request: null,
      schedule: [{ cron: '0 0 * * 1' }],
      workflow_dispatch: null,
    });
  });

  test('도는 중인 검사를 취소하지 않는다', () => {
    expect(workflow.concurrency).toBeUndefined();
  });

  test('push와 PR은 그 커밋까지의 이력을, 매주와 수동 실행은 모든 브랜치와 태그를 두 단계가 함께 본다', () => {
    expect(job.env).toEqual({
      SCAN_RANGE: "${{ (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && '--all' || github.sha }}",
    });
    expect([lineScanStep.env, objectScanStep.env]).toEqual([undefined, undefined]);
  });
});
