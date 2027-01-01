import { nativeRequestSchema } from '@tooday/shared';
import * as v from 'valibot';
import { vi } from 'vitest';
import type { NativeTransport } from '@/app/native-bridge/transport';

export function fakeTransport() {
  const sent: string[] = [];
  const listeners = new Set<(text: string) => void>();
  const transport = {
    send: vi.fn<NativeTransport['send']>((text) => {
      sent.push(text);
    }),
    listen: vi.fn<NativeTransport['listen']>((onText) => {
      listeners.add(onText);
      return () => listeners.delete(onText);
    }),
  };
  return {
    transport,
    sent,
    requests: () => sent.map((text) => v.parse(nativeRequestSchema, JSON.parse(text))),
    listening: () => listeners.size,
    answer: (message: unknown) => {
      for (const onText of listeners) onText(typeof message === 'string' ? message : JSON.stringify(message));
    },
  };
}
