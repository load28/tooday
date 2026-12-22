import * as v from 'valibot';

export const storableTextSchema = v.pipe(v.string(), v.excludes('\u0000', '저장할 수 없는 글자(U+0000)가 들어 있습니다'));
