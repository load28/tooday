import { describe, expect, test } from 'bun:test';
import { parseStringMap, trimSpaceLikeGo } from './alb-annotation.ts';

describe('trimSpaceLikeGo', () => {
  test('일반 공백과 Unicode White_Space를 앞뒤에서만 뗀다', () => {
    expect(trimSpaceLikeGo(' \t\u00a0a b\u2003\u3000 ')).toBe('a b');
  });

  test('U+0085는 떼고, White_Space가 아닌 폭 0 문자·U+FEFF는 남긴다(String.prototype.trim과 다른 자리)', () => {
    expect(trimSpaceLikeGo('\u0085a\u0085')).toBe('a');
    expect(trimSpaceLikeGo('\u200b\ufeffa\ufeff\u200b')).toBe('\u200b\ufeffa\ufeff\u200b');
  });
});

describe('parseStringMap', () => {
  test('쉼표로 나누고 첫 = 에서 키와 값을 나눠 순서대로 낸다', () => {
    expect(parseStringMap(' a = 1 , b=x=y,c=')).toEqual({
      entries: [
        { key: 'a', value: '1' },
        { key: 'b', value: 'x=y' },
        { key: 'c', value: '' },
      ],
      malformed: [],
      trailingComma: false,
    });
  });

  test('같은 키는 두 항목으로 남긴다(중복 판단은 검사가 한다)', () => {
    expect(parseStringMap('a=1,a=2').entries).toEqual([
      { key: 'a', value: '1' },
      { key: 'a', value: '2' },
    ]);
  });

  test('\\ 는 다음 글자를 그대로 넣어 쉼표가 값 안에 남는다', () => {
    expect(parseStringMap('a=1\\,b=2,c=3').entries).toEqual([
      { key: 'a', value: '1,b=2' },
      { key: 'c', value: '3' },
    ]);
  });

  test('쉼표 뒤 나머지에 = 가 없으면 나머지를 한 항목으로 남긴다', () => {
    expect(parseStringMap('a=1,b,c')).toEqual({ entries: [{ key: 'a', value: '1' }], malformed: ['b,c'], trailingComma: false });
  });

  test('끝 쉼표는 마지막 값에 붙고 표시된다', () => {
    expect(parseStringMap('a=1,b=2 , ')).toEqual({
      entries: [
        { key: 'a', value: '1' },
        { key: 'b', value: '2 ,' },
      ],
      malformed: [],
      trailingComma: true,
    });
  });

  test('= 가 없는 항목과 키가 빈 항목은 형식 오류다', () => {
    expect(parseStringMap(',a=1,=2,b=3')).toEqual({
      entries: [
        { key: 'a', value: '1' },
        { key: 'b', value: '3' },
      ],
      malformed: ['', '=2'],
      trailingComma: false,
    });
  });

  test('빈 값은 항목이 없다', () => {
    expect(parseStringMap('')).toEqual({ entries: [], malformed: [], trailingComma: false });
  });

  test('YAML이 접은 여러 줄 값(쉼표 뒤 공백)도 같은 규칙이다', () => {
    const folded = Bun.YAML.parse("v: 'a=1,\n  b=2'") as { v: string };
    expect(parseStringMap(folded.v).entries).toEqual([
      { key: 'a', value: '1' },
      { key: 'b', value: '2' },
    ]);
  });
});
