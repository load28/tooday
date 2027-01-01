import { type AppConfigResponse, appConfigResponseSchema } from '@tooday/shared';
import * as v from 'valibot';
import { ConfigError } from '#bff/platform/config-error';
import { type Env, nonEmpty, readBooleanFlag } from '#bff/platform/env';

type MinSupportedAppVersion = AppConfigResponse['minSupportedAppVersion'];

export interface NativeAppConfig {
  minSupportedAppVersion: MinSupportedAppVersion;
  /** T429: 앱 세션이 WebView용 표를 받을 수 있는가. T416이 모든 Pod에 배포된 뒤에 켠다. */
  webTicketsEnabled: boolean;
}

const MIN_APP_VERSION_ENV = {
  ios: 'BFF_MIN_APP_VERSION_IOS',
  android: 'BFF_MIN_APP_VERSION_ANDROID',
} as const satisfies Record<keyof MinSupportedAppVersion, string>;

export const NO_MIN_APP_VERSION = '0.0.0';

function readMinAppVersion(env: Env, platform: keyof MinSupportedAppVersion): string {
  const name = MIN_APP_VERSION_ENV[platform];
  const version = nonEmpty(env[name]) ?? NO_MIN_APP_VERSION;
  if (!v.is(appConfigResponseSchema.entries.minSupportedAppVersion.entries[platform], version)) {
    throw new ConfigError(`${name}는 점으로 나눈 정수 셋이어야 한다(정수마다 다섯 자리까지).`);
  }
  return version;
}

export function loadNativeAppConfig(env: Env): NativeAppConfig {
  return {
    minSupportedAppVersion: {
      ios: readMinAppVersion(env, 'ios'),
      android: readMinAppVersion(env, 'android'),
    },
    webTicketsEnabled: readBooleanFlag(env, 'BFF_WEB_TICKETS_ENABLED', false),
  };
}
