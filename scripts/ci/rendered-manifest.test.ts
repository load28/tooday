import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const repo = join(import.meta.dir, '../..');
const renderedFile = '"$RUNNER_TEMP/production.yaml"';
const renderedChecks = [
  'check-bff-shutdown-budget.ts',
  'check-alb-request-validation.ts',
  'check-web-stickiness.ts',
  'check-argocd-resource-annotations.ts',
  'check-argocd-sync-order.ts',
];

type Step = { name?: string; run?: string };
const checksSteps = (): Step[] => {
  const workflow = Bun.YAML.parse(readFileSync(join(repo, '.github/workflows/test.yml'), 'utf8')) as {
    jobs: { checks: { steps: Step[] } };
  };
  return workflow.jobs.checks.steps;
};

describe('렌더 결과 읽기', () => {
  test('YAML 읽기는 rendered-manifest.ts 한 곳에만 있다', () => {
    const readers = readdirSync(import.meta.dir)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
      .filter((file) => readFileSync(join(import.meta.dir, file), 'utf8').includes('Bun.YAML.parse'));
    expect(readers).toEqual(['rendered-manifest.ts']);
  });

  test('CI checks job은 한 번 렌더한 파일을 모든 렌더 검사에 준다', () => {
    const runs = checksSteps().map(({ run }) => run?.trim() ?? '');
    const render = runs.indexOf(`kustomize build deploy/k8s/overlays/production > ${renderedFile}`);
    expect(render).toBeGreaterThanOrEqual(0);
    expect(runs.filter((run) => run.startsWith('kustomize build'))).toHaveLength(1);
    for (const check of renderedChecks) {
      const uses = runs.flatMap((run, index) => (run.includes(`scripts/ci/${check}`) ? [{ run, index }] : []));
      expect(uses).toEqual([{ run: `bun scripts/ci/${check} ${renderedFile}`, index: expect.any(Number) }]);
      expect(uses[0]?.index).toBeGreaterThan(render);
    }
  });
});
