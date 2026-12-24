import { type Atom, createStoreContext, useCreateAtom } from '@tanstack/react-store';
import { type PropsWithChildren, useMemo } from 'react';
import type { PickedDay } from '@/features/today/week';

type TodayDateNavigationStore = {
  /** 사람이 고른 날. null이면 오늘을 따라간다. */
  pickedDayAtom: Atom<PickedDay | null>;
};

const { StoreProvider, useStoreContext } = createStoreContext<TodayDateNavigationStore>();
export const useTodayDateNavigationStore = useStoreContext;

export function TodayDateNavigationStoreProvider({ children }: PropsWithChildren) {
  const pickedDayAtom = useCreateAtom<PickedDay | null>(null);
  const value = useMemo(() => ({ pickedDayAtom }), [pickedDayAtom]);
  return <StoreProvider value={value}>{children}</StoreProvider>;
}
