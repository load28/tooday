import * as v from 'valibot';

export interface NativeTransport {
  send(text: string): void;
  listen(onText: (text: string) => void): () => void;
}

export type NativeHost = Pick<Window, 'addEventListener' | 'removeEventListener'> & {
  readonly webkit?: unknown;
  readonly tooday?: unknown;
};

export const IOS_NATIVE_EVENT = 'tooday:native';

const iosWebkitSchema = v.object({ messageHandlers: v.object({ tooday: v.object({ postMessage: v.function() }) }) });
const androidPortSchema = v.object({
  postMessage: v.function(),
  addEventListener: v.function(),
  removeEventListener: v.function(),
});
const iosEventSchema = v.object({ detail: v.string() });
const androidEventSchema = v.object({ data: v.string() });

type IosHandler = v.InferOutput<typeof iosWebkitSchema>['messageHandlers']['tooday'];
type AndroidPort = v.InferOutput<typeof androidPortSchema>;

function iosTransport(host: NativeHost, handler: IosHandler): NativeTransport {
  return {
    send: (text) => void handler.postMessage(text),
    listen: (onText) => {
      const listener = (event: Event) => {
        if (v.is(iosEventSchema, event)) onText(event.detail);
      };
      host.addEventListener(IOS_NATIVE_EVENT, listener);
      return () => host.removeEventListener(IOS_NATIVE_EVENT, listener);
    },
  };
}

function androidTransport(port: AndroidPort): NativeTransport {
  return {
    send: (text) => void port.postMessage(text),
    listen: (onText) => {
      const listener = (event: Event) => {
        if (v.is(androidEventSchema, event)) onText(event.data);
      };
      port.addEventListener('message', listener);
      return () => void port.removeEventListener('message', listener);
    },
  };
}

function isWindow(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'window' in value && value.window === value;
}

function findTransport(host: NativeHost): NativeTransport | null {
  const { webkit, tooday } = host;
  if (!isWindow(webkit) && v.is(iosWebkitSchema, webkit)) return iosTransport(host, webkit.messageHandlers.tooday);
  if (!isWindow(tooday) && v.is(androidPortSchema, tooday)) return androidTransport(tooday);
  return null;
}

export function detectNativeTransport(host: NativeHost): NativeTransport | null {
  try {
    return findTransport(host);
  } catch {
    return null;
  }
}
