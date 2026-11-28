import { type Atom, createStoreContext, useCreateAtom } from '@tanstack/react-store';
import { type PropsWithChildren, useMemo } from 'react';

/** 계정 삭제는 경고 → 비밀번호 재확인의 2단계 확인을 거친다 (T051 D) */
export type DeleteAccountStep = 'closed' | 'warning' | 'confirm';

type SettingsStore = {
  logoutConfirmationOpenAtom: Atom<boolean>;
  changePasswordOpenAtom: Atom<boolean>;
  logoutAllConfirmationOpenAtom: Atom<boolean>;
  deleteAccountStepAtom: Atom<DeleteAccountStep>;
};

const { StoreProvider, useStoreContext } = createStoreContext<SettingsStore>();
export const useSettingsStore = useStoreContext;

export function SettingsStoreProvider({ children }: PropsWithChildren) {
  const logoutConfirmationOpenAtom = useCreateAtom(false);
  const changePasswordOpenAtom = useCreateAtom(false);
  const logoutAllConfirmationOpenAtom = useCreateAtom(false);
  const deleteAccountStepAtom = useCreateAtom<DeleteAccountStep>('closed');
  const value = useMemo(
    () => ({ logoutConfirmationOpenAtom, changePasswordOpenAtom, logoutAllConfirmationOpenAtom, deleteAccountStepAtom }),
    [logoutConfirmationOpenAtom, changePasswordOpenAtom, logoutAllConfirmationOpenAtom, deleteAccountStepAtom],
  );
  return <StoreProvider value={value}>{children}</StoreProvider>;
}
