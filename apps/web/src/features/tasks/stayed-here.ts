import { useRouter } from '@tanstack/react-router';
import { useLayoutEffect, useRef } from 'react';

type Router = ReturnType<typeof useRouter>;

function finishMoving(router: Router): Promise<void> {
  if (!router.state.isLoading) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubscribe = router.subscribe('onResolved', () => {
      unsubscribe();
      resolve();
    });
  });
}

export function useStayedHere(): () => Promise<boolean> {
  const router = useRouter();
  const isShown = useRef(false);
  useLayoutEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  return async () => {
    await finishMoving(router);
    return isShown.current;
  };
}
