import type { AppErrorCode } from '@tooday/shared';
import { useState } from 'react';
import { hasAppErrorCode } from '@/shared/trpc-error';

type SubmitOnce = <T extends object, R>(content: T, send: (request: T & { id: string }) => Promise<R>) => Promise<R>;

export function createSubmitOnce(spentIdCode: AppErrorCode): SubmitOnce {
  const unsettledIds = new Map<string, string>();
  return async (content, send) => {
    const key = JSON.stringify(content);
    const id = unsettledIds.get(key) ?? crypto.randomUUID();
    unsettledIds.set(key, id);
    const settle = () => {
      if (unsettledIds.get(key) === id) unsettledIds.delete(key);
    };
    try {
      const result = await send({ ...content, id });
      settle();
      return result;
    } catch (error) {
      if (hasAppErrorCode(error, spentIdCode)) settle();
      throw error;
    }
  };
}

export function useSubmitOnce(spentIdCode: AppErrorCode): SubmitOnce {
  const [submitOnce] = useState(() => createSubmitOnce(spentIdCode));
  return submitOnce;
}
