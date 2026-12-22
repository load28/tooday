import * as v from 'valibot';

export function parseOutput<const TSchema extends v.GenericSchema>(
  name: string,
  schema: TSchema,
  value: unknown,
): v.InferOutput<TSchema> {
  const result = v.safeParse(schema, value);
  if (result.success) return result.output;
  const problems = result.issues.map((issue) => `${v.getDotPath(issue) ?? '(전체)'}: ${issue.type}`);
  throw new Error(`${name} 스키마에 맞지 않습니다: ${problems.join(', ')}`);
}
