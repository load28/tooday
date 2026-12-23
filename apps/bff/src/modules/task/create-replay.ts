import { type DOMAIN_ERROR_CODES, DomainError } from '#bff/platform/errors';

type NotFoundCode = typeof DOMAIN_ERROR_CODES.TASK_NOT_FOUND | typeof DOMAIN_ERROR_CODES.PROJECT_NOT_FOUND;

export function assertReplayable(
  created: { userId: string; deleted: boolean },
  { userId, notFound }: { userId: string; notFound: NotFoundCode },
): void {
  if (created.userId !== userId || created.deleted) throw new DomainError(notFound);
}
