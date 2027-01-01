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

const iosHostSchema = v.object({
  webkit: v.object({ messageHandlers: v.object({ tooday: v.object({ postMessage: v.function() }) }) }),
});
const androidHostSchema = v.object({
  tooday: v.object({ postMessage: v.function(), addEventListener: v.function(), removeEventListener: v.function() }),
});
const iosEventSchema = v.object({ detail: v.string() });
const androidEventSchema = v.object({ data: v.string() });

type IosHandler = v.InferOutput<typeof iosHostSchema>['webkit']['messageHandlers']['tooday'];
type AndroidPort = v.InferOutput<typeof androidHostSchema>['tooday'];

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

export function detectNativeTransport(host: NativeHost): NativeTransport | null {
  if (v.is(iosHostSchema, host)) return iosTransport(host, host.webkit.messageHandlers.tooday);
  if (v.is(androidHostSchema, host)) return androidTransport(host.tooday);
  return null;
}
