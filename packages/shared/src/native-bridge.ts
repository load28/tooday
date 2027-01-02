import * as v from 'valibot';

export const NATIVE_PROTOCOL = 1;

const emptyParams = v.record(v.string(), v.never());

export const APP_TABS = ['today', 'projects', 'insights'] as const;
export type AppTab = (typeof APP_TABS)[number];

export const NATIVE_TABS_VERSION = 1;
export const NATIVE_TABS_MARK = `TooDayTabs/${NATIVE_TABS_VERSION}`;

const NATIVE_TABS_MARK_PATTERN = /(?:^|\s)TooDayTabs\/(\d+)$/;

export function drawsNativeTabs(userAgent: string): boolean {
  return NATIVE_TABS_MARK_PATTERN.exec(userAgent)?.[1] === String(NATIVE_TABS_VERSION);
}

const tabSchema = v.picklist(APP_TABS);
const tabBarHeightSchema = v.pipe(v.number(), v.finite(), v.minValue(0));

export const nativeMethods = {
  initialize: {
    params: v.object({ protocol: v.number() }),
    result: v.object({
      protocol: v.number(),
      capabilities: v.array(v.string()),
      tabBarHeight: v.optional(tabBarHeightSchema),
    }),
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
  'chrome.changed': v.object({ tab: v.nullable(tabSchema), sheetOpen: v.boolean(), canGoBack: v.boolean() }),
} as const satisfies Record<string, v.GenericSchema>;

export const nativeToWebEvents = {
  'tab.selected': v.object({ tab: tabSchema }),
  'back.pressed': emptyParams,
  'layout.changed': v.object({ tabBarHeight: tabBarHeightSchema }),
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
export type WebToNativeParams<E extends WebToNativeEvent> = v.InferInput<(typeof webToNativeEvents)[E]>;
export type NativeToWebEvent = keyof typeof nativeToWebEvents;
export type NativeToWebParams<E extends NativeToWebEvent> = v.InferOutput<(typeof nativeToWebEvents)[E]>;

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

export const nativeToWebEventSchema = v.object({
  jsonrpc,
  method: v.string(),
  params: v.unknown(),
  id: absent,
});

export const nativeAnswerSchema = v.union([
  v.object({ jsonrpc, id: v.string(), result: v.unknown(), error: absent }),
  v.object({ jsonrpc, id: v.string(), error: v.object({ code: v.number(), message: v.string() }), result: absent }),
]);
