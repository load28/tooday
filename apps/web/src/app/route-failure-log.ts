import type { AnyRouteMatch } from '@tanstack/react-router';
import { buildLogRecord, errorMessage, type LogFields } from '@tooday/shared';
import * as v from 'valibot';
import { errorTraceOf, errorTraceSchema } from '@/app/response-free-errors';

type RouteMatch = Pick<AnyRouteMatch, 'routeId' | 'status' | 'error'>;

function readAs<const TSchema extends v.GenericSchema>(schema: TSchema, read: () => unknown): v.InferOutput<TSchema> | undefined {
  try {
    const result = v.safeParse(schema, read());
    return result.success ? result.output : undefined;
  } catch {
    return undefined;
  }
}

function routeFailureOf(matches: readonly RouteMatch[]): LogFields | undefined {
  const failed = matches.find(({ status }) => status === 'error');
  if (!failed) return undefined;
  const { error } = failed;
  return {
    routeId: matches.at(-1)?.routeId,
    failedRouteId: failed.routeId,
    message: errorMessage(error),
    stack: readAs(v.string(), () => (error instanceof Error ? error.stack : undefined)),
    ...readAs(errorTraceSchema, () => errorTraceOf(error)),
  };
}

export function logRouteFailure(matches: readonly RouteMatch[]): void {
  const failure = routeFailureOf(matches);
  if (!failure) return;
  console.error(JSON.stringify(buildLogRecord('error', 'ssr_route_failed', failure, new Date().toISOString())));
}
