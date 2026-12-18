import { readFileSync } from 'node:fs';

type ModuleRecord = { key: string; source: string; version: string };

const publicRegistryHost = 'registry.terraform.io';
const registryName = /^[0-9A-Za-z](?:[0-9A-Za-z-_]{0,62}[0-9A-Za-z])?$/;
const registryTargetSystem = /^[0-9a-z]{1,64}$/;

const isLocalPath = (source: string): boolean => source.startsWith('./') || source.startsWith('../');

const registryPackageParts = (source: string): readonly string[] => {
  const [packageAddress = ''] = source.split('//', 1);
  const parts = packageAddress.split('/');
  if (parts.length === 3) return parts;
  if (parts.length === 4 && parts[0] === publicRegistryHost) return parts.slice(1);
  return [];
};

const isPublicRegistryPackage = (source: string): boolean => {
  const [namespace = '', name = '', targetSystem = ''] = registryPackageParts(source);
  return registryName.test(namespace) && registryName.test(name) && registryTargetSystem.test(targetSystem);
};

const rejection = ({ source, version }: ModuleRecord): string | undefined => {
  if (isLocalPath(source)) return undefined;
  if (!isPublicRegistryPackage(source)) {
    return `공개 레지스트리(${publicRegistryHost})도 로컬 경로(./, ../)도 아닌 출처다`;
  }
  if (version === '') return '공개 레지스트리 주소인데 설치된 버전이 비어 있다';
  return undefined;
};

const isModuleRecord = (value: unknown): value is ModuleRecord => {
  if (typeof value !== 'object' || value === null) return false;
  const { key, source, version } = value as Record<string, unknown>;
  return typeof key === 'string' && typeof source === 'string' && typeof version === 'string';
};

const readModules = (text: string): ModuleRecord[] | string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return `JSON으로 읽을 수 없다: ${(error as Error).message}`;
  }
  const { format_version: formatVersion, modules } = (parsed ?? {}) as Record<string, unknown>;
  if (typeof formatVersion !== 'string' || formatVersion.split('.')[0] !== '1') {
    return `format_version의 주 번호가 1이어야 한다(지금: ${JSON.stringify(formatVersion) ?? '없음'})`;
  }
  if (!Array.isArray(modules)) return 'modules가 배열이 아니다';
  if (modules.length === 0) return 'modules가 비어 있다 — 이 저장소는 모듈 호출이 있으므로 init이나 명령이 잘못 돈 것이다';
  const records = modules.filter(isModuleRecord);
  if (records.length !== modules.length) {
    const malformed = modules.filter((module) => !isModuleRecord(module));
    return `key·source·version이 문자열이 아닌 항목이 있다: ${JSON.stringify(malformed)}`;
  }
  return records;
};

const fail: (errors: readonly string[]) => never = (errors) => {
  for (const error of errors) console.log(`::error::${error}`);
  process.exit(1);
};

const input = process.argv[2];
if (input === undefined) fail(['terraform modules -json 출력 파일 경로를 인자로 준다']);

const modules = readModules(readFileSync(input, 'utf8'));
if (typeof modules === 'string') fail([`${input}: ${modules}`]);

const errors = modules.flatMap((record) => {
  const reason = rejection(record);
  return reason === undefined ? [] : [`모듈 ${record.key}(source "${record.source}"): ${reason}`];
});
if (errors.length > 0) fail(errors);

for (const { key, source, version } of modules) console.log(`${key}\t${source}\t${version || '-'}`);
console.log(`${modules.length}개 모듈(중첩 포함)의 출처가 모두 공개 레지스트리 또는 로컬 경로다`);
