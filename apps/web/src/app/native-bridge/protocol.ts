import {
  type NativeMethod,
  type NativeParams,
  type NativeResult,
  nativeAnswerSchema,
  nativeMethods,
  type WebToNativeEvent,
  type WebToNativeParams,
} from '@tooday/shared';
import * as v from 'valibot';
import type { NativeTransport } from '@/app/native-bridge/transport';

export const NATIVE_TIMEOUTS_MS = {
  initialize: 5_000,
  'session.renew': 15_000,
  'session.end': 5_000,
  'account.open': null,
} as const satisfies Record<NativeMethod, number | null>;

export class NativeProtocolError extends Error {
  constructor(method: NativeMethod) {
    super(`native answer does not match the contract: ${method}`);
    this.name = 'NativeProtocolError';
  }
}

export class NativeCallError extends Error {
  readonly code: number;

  constructor(method: NativeMethod, code: number) {
    super(`native call failed: ${method} (${code})`);
    this.name = 'NativeCallError';
    this.code = code;
  }
}

export class NativeTimeoutError extends Error {
  constructor(method: NativeMethod) {
    super(`native call timed out: ${method}`);
    this.name = 'NativeTimeoutError';
  }
}

export class NativeClosedError extends Error {
  constructor(method: NativeMethod) {
    super(`native bridge is closed: ${method}`);
    this.name = 'NativeClosedError';
  }
}

export interface NativeBridge {
  call<M extends NativeMethod>(method: M, params: NativeParams<M>): Promise<NativeResult<M>>;
  notify<E extends WebToNativeEvent>(event: E, params: WebToNativeParams<E>): void;
  close(): void;
}

interface Waiting {
  answer(message: unknown): void;
  close(): void;
}

const addressedSchema = v.object({ id: v.string() });

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createNativeBridge(transport: NativeTransport): NativeBridge {
  const waiting = new Map<string, Waiting>();
  let closed = false;

  const stopListening = transport.listen((text) => {
    const message = parseJson(text);
    if (v.is(addressedSchema, message)) waiting.get(message.id)?.answer(message);
  });

  function call<M extends NativeMethod>(method: M, params: NativeParams<M>): Promise<NativeResult<M>> {
    if (closed) return Promise.reject(new NativeClosedError(method));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timeoutMs = NATIVE_TIMEOUTS_MS[method];
      const timer = timeoutMs === null ? undefined : setTimeout(() => fail(new NativeTimeoutError(method)), timeoutMs);
      function forget() {
        clearTimeout(timer);
        waiting.delete(id);
      }
      function fail(error: unknown) {
        forget();
        reject(error);
      }

      waiting.set(id, {
        answer: (message) => {
          forget();
          const answer = v.safeParse(nativeAnswerSchema, message);
          if (!answer.success) return reject(new NativeProtocolError(method));
          if (answer.output.error) return reject(new NativeCallError(method, answer.output.error.code));
          const result = v.safeParse(nativeMethods[method].result, answer.output.result);
          if (!result.success) return reject(new NativeProtocolError(method));
          resolve(result.output);
        },
        close: () => fail(new NativeClosedError(method)),
      });
      try {
        transport.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      } catch (error) {
        fail(error);
      }
    });
  }

  return {
    call,
    notify: (event, params) => transport.send(JSON.stringify({ jsonrpc: '2.0', method: event, params })),
    close: () => {
      if (closed) return;
      closed = true;
      stopListening();
      for (const entry of [...waiting.values()]) entry.close();
    },
  };
}
