import { describe, expect, test } from 'bun:test';
import { digestError, openApiSource, openApiUrl, readPodSchema, tagErrors } from './kubernetes-openapi.ts';
import { kubernetesOpenApi } from './pinned-kubernetes-openapi.ts';

const podSpecName = 'io.k8s.api.core.v1.PodSpec';
const containerName = 'io.k8s.api.core.v1.Container';
const schemaOf = (keys: readonly string[]) => ({ type: 'object', properties: Object.fromEntries(keys.map((key) => [key, {}])) });
const openApiWith = (schemas: Record<string, unknown>) => ({ openapi: '3.0.0', components: { schemas } });
const podSpec = schemaOf(['volumes', 'containers', 'hostIPC']);
const container = schemaOf(['name', 'image', 'tty']);

describe('readPodSchema', () => {
  test('PodSpec·Container properties 키를 그대로 읽는다', () => {
    expect(readPodSchema(openApiWith({ [podSpecName]: podSpec, [containerName]: container }))).toEqual({
      schema: { podSpec: ['volumes', 'containers', 'hostIPC'], container: ['name', 'image', 'tty'] },
    });
  });

  test.each([
    ['PodSpec 없음', { [containerName]: container }, [`components.schemas["${podSpecName}"]가 객체여야 한다(지금: 없음)`]],
    ['Container 없음', { [podSpecName]: podSpec }, [`components.schemas["${containerName}"]가 객체여야 한다(지금: 없음)`]],
    [
      '둘 다 없음',
      {},
      [
        `components.schemas["${podSpecName}"]가 객체여야 한다(지금: 없음)`,
        `components.schemas["${containerName}"]가 객체여야 한다(지금: 없음)`,
      ],
    ],
    [
      'PodSpec이 배열',
      { [podSpecName]: [], [containerName]: container },
      [`components.schemas["${podSpecName}"]가 객체여야 한다(지금: [])`],
    ],
  ])('%s', (_, schemas, errors) => {
    expect(readPodSchema(openApiWith(schemas))).toEqual({ errors });
  });

  test.each([
    ['없음', {}, '없음'],
    ['null', { properties: null }, 'null'],
    ['배열', { properties: ['volumes'] }, '["volumes"]'],
    ['빈 객체', { properties: {} }, '{}'],
  ])('PodSpec properties %s', (_, schema, shown) => {
    expect(readPodSchema(openApiWith({ [podSpecName]: { type: 'object', ...schema }, [containerName]: container }))).toEqual({
      errors: [`components.schemas["${podSpecName}"].properties가 비어 있지 않은 객체여야 한다(지금: ${shown})`],
    });
  });

  test('Container properties 빈 객체', () => {
    expect(readPodSchema(openApiWith({ [podSpecName]: podSpec, [containerName]: { properties: {} } }))).toEqual({
      errors: [`components.schemas["${containerName}"].properties가 비어 있지 않은 객체여야 한다(지금: {})`],
    });
  });

  test.each([
    ['최상위 배열', []],
    ['components 없음', { openapi: '3.0.0' }],
    ['schemas 문자열', { components: { schemas: 'io.k8s.api.core.v1.PodSpec' } }],
  ])('%s', (_, openapi) => {
    expect(readPodSchema(openapi)).toEqual({
      errors: [
        `components.schemas["${podSpecName}"]가 객체여야 한다(지금: 없음)`,
        `components.schemas["${containerName}"]가 객체여야 한다(지금: 없음)`,
      ],
    });
  });
});

describe('digestError', () => {
  const content = new TextEncoder().encode('{"openapi":"3.0.0"}\n');
  const digest = new Bun.CryptoHasher('sha256').update(content).digest('hex');
  const mismatch = (expected: string) => `sha256이 정확히 ${expected}이어야 한다(지금: ${digest})`;

  test('정확히 같으면 통과', () => {
    expect(digestError(digest, content)).toBeUndefined();
  });

  test.each([
    ['대문자 hex', digest.toUpperCase()],
    ['앞 공백', ` ${digest}`],
    ['끝 공백', `${digest} `],
    ['한 글자 다름', `${digest.slice(0, -1)}${digest.endsWith('0') ? '1' : '0'}`],
    ['빈 문자열', ''],
  ])('%s는 오류', (_, expected) => {
    expect(digestError(expected, content)).toBe(mismatch(expected));
  });

  test('내용이 한 바이트 달라도 오류', () => {
    expect(digestError(digest, new TextEncoder().encode('{"openapi":"3.0.1"}\n'))).toStartWith('sha256이 정확히');
  });
});

describe('tagErrors', () => {
  test.each([['v1.33.0'], ['v1.33.13'], ['v1.33.100']])('%s는 통과', (tag) => {
    expect(tagErrors({ kubernetesVersion: '1.33', tag })).toEqual([]);
  });

  test.each([
    ['v 없음', '1.33.13'],
    ['패치 없음', 'v1.33'],
    ['다른 minor', 'v1.34.0'],
    ['점 대신 다른 글자', 'v1x33.13'],
    ['끝 공백', 'v1.33.13 '],
    ['앞 공백', ' v1.33.13'],
    ['빈 문자열', ''],
    ['패치가 x', 'v1.33.x'],
    ['패치 앞 0', 'v1.33.013'],
    ['프리릴리스', 'v1.33.13-rc.0'],
    ['패치 뒤 점', 'v1.33.13.'],
  ])('%s는 오류', (_, tag) => {
    expect(tagErrors({ kubernetesVersion: '1.33', tag })).toEqual([
      `tag가 정확히 v1.33.<패치 번호> 꼴이어야 한다(지금: ${JSON.stringify(tag)}) — 쿠버네티스 1.33의 릴리스 태그를 가리킨다`,
    ]);
  });
});

describe('고정한 출처 데이터', () => {
  test('태그가 버전과 맞고 sha256이 소문자 hex 64자다', () => {
    expect(tagErrors(kubernetesOpenApi)).toEqual([]);
    expect(kubernetesOpenApi.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('URL과 출처 표기는 태그와 경로로 만든다', () => {
    expect(openApiUrl({ tag: 'v1.33.13', path: 'api/openapi-spec/v3/api__v1_openapi.json' })).toBe(
      'https://raw.githubusercontent.com/kubernetes/kubernetes/v1.33.13/api/openapi-spec/v3/api__v1_openapi.json',
    );
    expect(openApiSource({ tag: 'v1.33.13', path: 'api/openapi-spec/v3/api__v1_openapi.json' })).toBe(
      'kubernetes v1.33.13 api/openapi-spec/v3/api__v1_openapi.json',
    );
  });
});
