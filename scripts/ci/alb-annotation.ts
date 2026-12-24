export type StringMapEntry = { key: string; value: string };
export type StringMap = { entries: StringMapEntry[]; malformed: string[]; trailingComma: boolean };

export const trimSpaceLikeGo = (text: string): string => text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');

const splitLikeController = (value: string): { items: string[]; trailingComma: boolean } => {
  const items: string[] = [];
  let current = '';
  let trailingComma = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === '\\' && index + 1 < value.length) {
      current += value[index + 1];
      index++;
    } else if (char === ',') {
      const remaining = trimSpaceLikeGo(value.slice(index + 1));
      if (remaining.includes('=')) {
        items.push(trimSpaceLikeGo(current));
        current = '';
      } else if (remaining.length > 0) {
        items.push(trimSpaceLikeGo(current), remaining);
        return { items, trailingComma };
      } else {
        current += char;
        trailingComma = true;
      }
    } else {
      current += char;
    }
  }
  if (current.length > 0) items.push(trimSpaceLikeGo(current));
  return { items, trailingComma };
};

const entryOf = (item: string): StringMapEntry | undefined => {
  const separator = item.indexOf('=');
  if (separator === -1) return undefined;
  const key = trimSpaceLikeGo(item.slice(0, separator));
  return key === '' ? undefined : { key, value: trimSpaceLikeGo(item.slice(separator + 1)) };
};

export const parseStringMap = (value: string): StringMap => {
  const { items, trailingComma } = splitLikeController(value);
  const parsed = items.map((item) => ({ item, entry: entryOf(item) }));
  return {
    entries: parsed.flatMap(({ entry }) => (entry === undefined ? [] : [entry])),
    malformed: parsed.filter(({ entry }) => entry === undefined).map(({ item }) => item),
    trailingComma,
  };
};

export type Attributes = { values: ReadonlyMap<string, string>; errors: string[] };

export const readAttributes = (annotation: string, raw: unknown): Attributes => {
  const { entries, malformed, trailingComma } = parseStringMap(typeof raw === 'string' ? raw : '');
  const keys = entries.map(({ key }) => key);
  const duplicates = [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))];
  return {
    values: new Map(entries.map(({ key, value }) => [key, value])),
    errors: [
      ...malformed.map((item) => `${annotation}에 키=값 형식이 아닌 항목 "${item}"가 있다`),
      ...(trailingComma ? [`${annotation} 값이 쉼표로 끝난다 — 컨트롤러는 그 쉼표를 마지막 값에 붙여 보낸다`] : []),
      ...duplicates.map((key) => `${annotation}에 ${key}가 두 번 이상 있다 — 컨트롤러는 뒤 값을 써서 앞 값이 가려진다`),
    ],
  };
};
