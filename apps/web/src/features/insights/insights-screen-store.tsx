import { type Atom, createStoreContext, useCreateAtom } from '@tanstack/react-store';
import type { InsightPeriod } from '@tooday/shared';
import { type PropsWithChildren, useMemo } from 'react';

/** 기본 분석 기간 — 초기 유저는 데이터가 적고 90일은 모바일 차트 폭에 안 맞는다 (스펙 T050 1절). */
export const DEFAULT_INSIGHT_PERIOD: InsightPeriod = 28;

type InsightsScreenStore = {
  periodAtom: Atom<InsightPeriod>;
};

const { StoreProvider, useStoreContext } = createStoreContext<InsightsScreenStore>();
export const useInsightsScreenStore = useStoreContext;

/** 기간 토글은 화면 UI 상태라 페이지 Store(Provider 범위 Atom)가 소유한다. 서버 데이터는 복사하지 않는다. */
export function InsightsScreenStoreProvider({ children }: PropsWithChildren) {
  const periodAtom = useCreateAtom<InsightPeriod>(DEFAULT_INSIGHT_PERIOD);
  const value = useMemo(() => ({ periodAtom }), [periodAtom]);
  return <StoreProvider value={value}>{children}</StoreProvider>;
}
