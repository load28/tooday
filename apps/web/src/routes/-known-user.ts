import { getRouterInstance } from '@tanstack/react-start';

export async function isUserKnownToServer(): Promise<boolean> {
  const router = await getRouterInstance();
  return (await router.options.context.auth.resolveUser()) !== null;
}
