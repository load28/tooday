export const APP_LOGINS = ['tooday_app_1', 'tooday_app_2'] as const;
export type AppLoginName = (typeof APP_LOGINS)[number];
export const APP_LOGIN_CONNECTION_LIMIT = 150;
