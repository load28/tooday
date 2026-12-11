import * as stylex from '@stylexjs/stylex';
import { revalidateLogic, useForm } from '@tanstack/react-form';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  APP_ERROR_CODES,
  type LoginRequest,
  loginRequestSchema,
  MAX_EMAIL_LENGTH,
  MAX_LOGIN_PASSWORD_LENGTH,
} from '@tooday/shared';
import * as v from 'valibot';
import { useAuthAction } from '@/entities/auth/context';
import { styles } from '@/features/auth/login-screen.styles';
import { fieldErrorMessage, fieldErrors, formError, useFormMessages } from '@/shared/form';
import { useT } from '@/shared/i18n';
import { hasAppErrorCode, hasTrpcErrorCode, TRPC_ERROR_CODES } from '@/shared/trpc-error';
import { Button, HStack, Screen, Stack, Text, TextField } from '@/shared/ui';

const loginFormSchema = v.object({
  ...loginRequestSchema.entries,
});

type LoginFormValues = v.InferInput<typeof loginFormSchema>;

function toLoginRequest({ email, password }: LoginFormValues): LoginRequest {
  return { email, password };
}

export function LoginScreen() {
  const navigate = useNavigate();
  const login = useAuthAction('login');
  const t = useT();

  const messages = useFormMessages(loginFormSchema, (t) => ({
    email: { min_length: t.auth.login.emailRequired, max_length: t.auth.email.tooLong({ max: MAX_EMAIL_LENGTH }) },
    password: {
      min_length: t.auth.login.passwordRequired,
      max_length: t.auth.password.tooLong({ max: MAX_LOGIN_PASSWORD_LENGTH }),
    },
  }));

  const form = useForm({
    defaultValues: { email: '', password: '' },
    validationLogic: revalidateLogic(),
    validators: {
      onDynamic: loginFormSchema,
      onSubmitAsync: async ({ value }) => {
        try {
          await login.mutateAsync(toLoginRequest(value));
          await navigate({ to: '/today' });
        } catch (error) {
          if (
            hasAppErrorCode(error, APP_ERROR_CODES.INVALID_CREDENTIALS) ||
            hasTrpcErrorCode(error, TRPC_ERROR_CODES.unauthorized)
          ) {
            return fieldErrors(loginFormSchema, { password: t.auth.login.invalidCredentials });
          }
          if (hasAppErrorCode(error, APP_ERROR_CODES.RATE_LIMITED) || hasTrpcErrorCode(error, TRPC_ERROR_CODES.tooManyRequests)) {
            return formError(t.auth.rateLimited);
          }
          if (
            hasAppErrorCode(error, APP_ERROR_CODES.SERVER_BUSY) ||
            hasTrpcErrorCode(error, TRPC_ERROR_CODES.serviceUnavailable)
          ) {
            return formError(t.auth.serverBusy);
          }
          return formError(t.common.error.unexpected);
        }
      },
    },
  });

  return (
    <Screen>
      <form
        {...stylex.props(styles.form)}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <Stack gap="lg">
          <Text variant="label" tone="brand">
            {t.common.brand}
          </Text>
          <Text as="h1" variant="display">
            {t.auth.login.title}
          </Text>
          <Text variant="body" tone="tertiary">
            {t.auth.login.subtitle}
          </Text>
        </Stack>

        <Stack gap="2xl">
          <form.Field name="email">
            {(field) => (
              <TextField
                label={t.auth.email.label}
                size="xl"
                type="email"
                name="email"
                inputMode="email"
                autoComplete="email"
                maxLength={MAX_EMAIL_LENGTH}
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t.auth.email.placeholder}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.currentTarget.value)}
                error={fieldErrorMessage(field.state.meta.errors, messages.email)}
              />
            )}
          </form.Field>
          <form.Field name="password">
            {(field) => (
              <TextField
                label={t.auth.password.label}
                size="xl"
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder={t.auth.login.passwordPlaceholder}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.currentTarget.value)}
                error={fieldErrorMessage(field.state.meta.errors, messages.password)}
              />
            )}
          </form.Field>
        </Stack>

        <Stack gap="2xl">
          <form.Subscribe selector={(state) => [state.values, state.isSubmitting] as const}>
            {([values, isSubmitting]) => (
              <Button
                type="submit"
                tone="brand"
                size="xl"
                fullWidth
                disabled={!(values.email.trim() && values.password)}
                loading={isSubmitting}
              >
                {t.auth.login.submit}
              </Button>
            )}
          </form.Subscribe>
          <form.Subscribe selector={(state) => state.errorMap.onSubmit}>
            {(formError) =>
              typeof formError === 'string' ? (
                <Text variant="bodySm" tone="danger" align="center">
                  {formError}
                </Text>
              ) : null
            }
          </form.Subscribe>
          <HStack gap="0" justify="center">
            <Text variant="bodySm" tone="tertiary">
              {t.auth.login.noAccount}
            </Text>
            <Button asChild tone="brandGhost" size="sm">
              <Link to="/signup">{t.auth.login.signupLink}</Link>
            </Button>
          </HStack>
        </Stack>
      </form>
    </Screen>
  );
}
