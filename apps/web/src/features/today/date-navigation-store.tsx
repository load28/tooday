import { type Atom, createStoreContext, useCreateAtom } from '@tanstack/react-store';
import { type PropsWithChildren, useMemo } from 'react';
import type { PickedDay } from '@/features/today/week';

type TodayDateNavigationStore = {
  pickedDayAtom: Atom<PickedDay | null>;
};

const { StoreProvider, useStoreContext } = createStoreContext<TodayDateNavigationStore>();
export const useTodayDateNavigationStore = useStoreContext;

export function TodayDateNavigationStoreProvider({ children }: PropsWithChildren) {
  const pickedDayAtom = useCreateAtom<PickedDay | null>(null);
  const value = useMemo(() => ({ pickedDayAtom }), [pickedDayAtom]);
  return <StoreProvider value={value}>{children}</StoreProvider>;
}
