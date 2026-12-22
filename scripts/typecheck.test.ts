import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fields } from './ci/rendered-manifest.ts';

const repo = join(import.meta.dir, '..');

describe('scripts 타입 검사의 범위와 규칙', () => {
  const typeScriptFiles = [...new Bun.Glob('**/*.{ts,tsx,mts,cts}').scanSync({ cwd: import.meta.dir, dot: true })];
  const tsc = (...args: readonly string[]): string => {
    const { exitCode, stdout } = Bun.spawnSync([join(repo, 'node_modules/.bin/tsc'), ...args], { cwd: repo });
    expect(exitCode).toBe(0);
    return stdout.toString();
  };

  test('scripts 아래의 모든 TypeScript 파일을 검사한다', () => {
    const checked = tsc('--listFilesOnly', '-p', 'scripts').split('\n');
    expect(typeScriptFiles).toContain('typecheck.test.ts');
    expect(typeScriptFiles.filter((file) => !checked.includes(resolve(import.meta.dir, file)))).toEqual([]);
  });

  test('파일 전체의 검사를 끄는 주석이 없다', () => {
    const unchecked = typeScriptFiles.filter((file) =>
      /^\s*\/\/\/?\s*@ts-nocheck/m.test(readFileSync(join(import.meta.dir, file), 'utf8')),
    );
    expect(unchecked).toEqual([]);
  });

  test('BFF와 같은 컴파일러 옵션을 쓴다', () => {
    const optionsOf = (project: string) => fields(JSON.parse(tsc('--showConfig', '-p', project)))?.compilerOptions;
    const options = optionsOf('scripts');
    expect(options).toBeDefined();
    expect(options).toEqual(optionsOf('apps/bff'));
  });
});

describe('bun run typecheck', () => {
  const workDir = mkdtempSync(join(tmpdir(), 'typecheck-'));
  const bin = join(workDir, 'node_modules/.bin');
  const log = join(workDir, 'calls.log');
  mkdirSync(bin, { recursive: true });
  copyFileSync(join(repo, 'package.json'), join(workDir, 'package.json'));
  beforeEach(() => rmSync(log, { force: true }));
  afterAll(() => rmSync(workDir, { recursive: true, force: true }));

  const run = (exitCodes: { readonly tsc: number; readonly turbo: number }) => {
    for (const [tool, exitCode] of Object.entries(exitCodes)) {
      writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> "${log}"\nexit ${exitCode}\n`, { mode: 0o755 });
    }
    const { exitCode } = Bun.spawnSync([process.execPath, 'run', 'typecheck'], { cwd: workDir });
    return { exitCode, calls: existsSync(log) ? readFileSync(log, 'utf8').trimEnd().split('\n') : [] };
  };

  test('scripts와 워크스페이스를 모두 검사한다', () => {
    expect(run({ tsc: 0, turbo: 0 })).toEqual({ exitCode: 0, calls: ['tsc --noEmit -p scripts', 'turbo run typecheck'] });
  });

  test.each([
    { tsc: 2, turbo: 0 },
    { tsc: 0, turbo: 1 },
  ])('한쪽이라도 실패하면 실패한다: %o', (exitCodes) => {
    expect(run(exitCodes).exitCode).not.toBe(0);
  });
});

test('CI 연결: checks job이 의존성을 설치한 뒤 이 테스트와 타입 검사를 돌린다', () => {
  const workflow = fields(Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')));
  const steps = fields(fields(workflow?.jobs)?.checks)?.steps;
  const runs = Array.isArray(steps) ? steps.map((step) => fields(step)?.run) : [];
  const install = runs.indexOf('bun install --frozen-lockfile');
  expect(install).toBeGreaterThanOrEqual(0);
  expect(runs.indexOf('bun test ./scripts/typecheck.test.ts')).toBeGreaterThan(install);
  const typecheck = runs.indexOf('bun run typecheck');
  expect(typecheck).toBeGreaterThan(install);
  expect(steps).toHaveProperty([typecheck], { name: 'Typecheck', run: 'bun run typecheck' });
});
