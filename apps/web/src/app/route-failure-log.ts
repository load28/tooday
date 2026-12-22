import type { AnyRouteMatch } from '@tanstack/react-router';
import { buildLogRecord, errorMessage, type LogFields } from '@tooday/shared';
import { errorTraceOf } from '@/app/response-free-errors';

type RouteMatch = Pick<AnyRouteMatch, 'routeId' | 'status' | 'error'>;

function routeFailureOf(matches: readonly RouteMatch[]): LogFields | undefined {
  const failed = matches.find(({ status }) => status === 'error');
  if (!failed) return undefined;
  const { error } = failed;
  return {
    routeId: matches.at(-1)?.routeId,
    failedRouteId: failed.routeId,
    message: errorMessage(error),
    stack: error instanceof Error ? error.stack : undefined,
    ...errorTraceOf(error),
  };
}

export function logRouteFailure(matches: readonly RouteMatch[]): void {
  const failure = routeFailureOf(matches);
  if (!failure) return;
  console.error(JSON.stringify(buildLogRecord('error', 'ssr_route_failed', failure, new Date().toISOString())));
}
