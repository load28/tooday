// 다른 쪽 BFF가 낸 답을 이 트리의 스키마가 받는지: bun src/tmp303accept.ts <file.full> <file.all>
import { insightSchema, taskInsightsResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
const lines = async (path: string) => (await Bun.file(path).text()).split('\n').map((line) => JSON.parse(line));
const full = await lines(process.argv[2] as string);
const all = await lines(process.argv[3] as string);
const kept = (schema: v.GenericSchema, value: unknown) => v.is(schema, value) && Bun.deepEquals(v.parse(schema, value), value, true);
console.log('응답', full.length, '거절되거나 달라진 것', full.filter((row) => !kept(taskInsightsResponseSchema, row)).length);
console.log('진단 목록', all.length, '진단', all.flat().length, '거절되거나 달라진 것', all.filter((row) => !kept(v.array(insightSchema), row)).length);
