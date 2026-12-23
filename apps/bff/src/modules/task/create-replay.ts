import { DomainError, type DomainErrorCode } from '#bff/platform/errors';

export function assertReplayable(
  created: { userId: string; deleted: boolean },
  { userId, notFound }: { userId: string; notFound: DomainErrorCode },
): void {
  if (created.userId !== userId || created.deleted) throw new DomainError(notFound);
}
