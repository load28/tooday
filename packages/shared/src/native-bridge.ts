import * as v from 'valibot';

export const NATIVE_PROTOCOL = 1;

const emptyParams = v.record(v.string(), v.never());

export const nativeMethods = {
  initialize: {
    params: v.object({ protocol: v.number() }),
    result: v.object({ protocol: v.number(), capabilities: v.array(v.string()) }),
  },
  'session.renew': {
    params: emptyParams,
    result: v.object({ status: v.picklist(['renewed', 'signed-out']) }),
  },
  'session.end': {
    params: emptyParams,
    result: v.object({ status: v.picklist(['ended']) }),
  },
  'account.open': {
    params: v.object({ screen: v.picklist(['change-password', 'delete-account']) }),
    result: v.object({ status: v.picklist(['completed', 'cancelled']) }),
  },
} as const satisfies Record<string, { params: v.GenericSchema; result: v.GenericSchema }>;

export const webToNativeEvents = {
  initialized: emptyParams,
  'cookies.changed': emptyParams,
} as const satisfies Record<string, v.GenericSchema>;

export const NATIVE_ERROR_CODES = {
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unavailable: 1,
  denied: 2,
  busy: 3,
} as const;

export type NativeMethod = keyof typeof nativeMethods;
export type NativeCapability = Exclude<NativeMethod, 'initialize'>;
export type NativeParams<M extends NativeMethod> = v.InferInput<(typeof nativeMethods)[M]['params']>;
export type NativeResult<M extends NativeMethod> = v.InferOutput<(typeof nativeMethods)[M]['result']>;
export type WebToNativeEvent = keyof typeof webToNativeEvents;

const jsonrpc = v.literal('2.0');
const absent = v.optional(v.never());

export const nativeRequestSchema = v.object({
  jsonrpc,
  id: v.string(),
  method: v.string(),
  params: v.unknown(),
});

export const webToNativeEventSchema = v.object({
  jsonrpc,
  method: v.string(),
  params: v.unknown(),
});

export const nativeAnswerSchema = v.union([
  v.object({ jsonrpc, id: v.string(), result: v.unknown(), error: absent }),
  v.object({ jsonrpc, id: v.string(), error: v.object({ code: v.number(), message: v.string() }), result: absent }),
]);
