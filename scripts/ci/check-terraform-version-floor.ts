import { readFileSync } from 'node:fs';
import { readConfigInspect } from './terraform-config-inspect.ts';

type Line = { major: number; minor: number };

const goSpace = '[\\t\\n\\f\\r ]*';
const floorConstraint = new RegExp(`^${goSpace}>=${goSpace}([0-9]+)\\.([0-9]+)${goSpace}$`);
const releaseVersion = /^([0-9]+)\.([0-9]+)\.([0-9]+)$/;

const lineOf = (match: RegExpExecArray): Line => ({ major: Number(match[1]), minor: Number(match[2]) });
const formatLine = ({ major, minor }: Line): string => `${major}.${minor}`;

const readRequiredCore = (text: string): { constraint: string } | { error: string } => {
  const config = readConfigInspect(text);
  if ('error' in config) return config;
  const { required_core: requiredCore } = config.module;
  if (requiredCore === undefined) {
    return { error: 'required_core가 없다 — terraform 블록에 required_version이 있어야 한다' };
  }
  if (!Array.isArray(requiredCore) || !requiredCore.every((item) => typeof item === 'string')) {
    return { error: `required_core가 문자열 배열이 아니다: ${JSON.stringify(requiredCore)}` };
  }
  const [constraint, ...otherConstraints] = requiredCore;
  if (constraint === undefined || otherConstraints.length > 0) {
    return {
      error:
        `required_version이 정확히 하나여야 한다(지금 ${requiredCore.length}개: ${JSON.stringify(requiredCore)}) — ` +
        '여러 제약은 Terraform이 모두 만족하기를 요구하므로 하한 하나로 볼 수 없다',
    };
  }
  return { constraint };
};

const readFloor = (constraint: string): Line | { error: string } => {
  const match = floorConstraint.exec(constraint);
  if (match === null) {
    return { error: `required_version ${JSON.stringify(constraint)}: ">= MAJOR.MINOR" 하나여야 한다 — 하한은 minor 줄로 적는다` };
  }
  return lineOf(match);
};

const readRelease = (version: string): Line | { error: string } => {
  const match = releaseVersion.exec(version);
  if (match === null) {
    return { error: `CI Terraform 버전 ${JSON.stringify(version)}: MAJOR.MINOR.PATCH여야 한다(v 접두·사전 출시 없음)` };
  }
  return lineOf(match);
};

const fail: (error: string) => never = (error) => {
  console.log(`::error::${error}`);
  process.exit(1);
};

const [input, ciVersion] = process.argv.slice(2);
if (input === undefined || ciVersion === undefined) {
  fail('terraform-config-inspect --json 출력 파일 경로와 CI Terraform 버전을 인자로 준다');
}

const requiredCore = readRequiredCore(readFileSync(input, 'utf8'));
if ('error' in requiredCore) fail(`${input}: ${requiredCore.error}`);
const { constraint } = requiredCore;

const floor = readFloor(constraint);
if ('error' in floor) fail(floor.error);

const release = readRelease(ciVersion);
if ('error' in release) fail(release.error);

if (floor.major !== release.major || floor.minor !== release.minor) {
  fail(
    `CI Terraform ${ciVersion}의 줄(${formatLine(release)})이 required_version ${JSON.stringify(constraint)}의 ` +
      `하한 줄(${formatLine(floor)})과 다르다 — CI가 하한 줄을 돌려야 그 하한에서 동작한다는 것이 증명된다`,
  );
}

console.log(`CI Terraform ${ciVersion}의 줄이 required_version ${JSON.stringify(constraint)}의 하한 줄과 같다`);
