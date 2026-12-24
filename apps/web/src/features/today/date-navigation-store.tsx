import { type Atom, createStoreContext, useCreateAtom } from '@tanstack/react-store';
import { type PropsWithChildren, useMemo } from 'react';

type TodayDateNavigationStore = {
  /** 사람이 고른 날('YYYY-MM-DD'). null이면 오늘을 따라간다. */
  pickedDateAtom: Atom<string | null>;
};

const { StoreProvider, useStoreContext } = createStoreContext<TodayDateNavigationStore>();
export const useTodayDateNavigationStore = useStoreContext;

export function TodayDateNavigationStoreProvider({ children }: PropsWithChildren) {
  const pickedDateAtom = useCreateAtom<string | null>(null);
  const value = useMemo(() => ({ pickedDateAtom }), [pickedDateAtom]);
  return <StoreProvider value={value}>{children}</StoreProvider>;
}
