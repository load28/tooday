D='apps/web/src/features/auth/';A=D+'account-sheet-actions.tsx';L=D+'logout-sheets.tsx';C=D+'change-password-sheet.tsx';X=D+'delete-account-sheet.tsx'
TEST='cd apps/web; vitest run src/features/auth && tsc --noEmit -p .'
MUTANTS=[('바꾸지 않음',A,'tone={tone}','tone={tone}'),
('오류를 낭독기에 안 알림',A,' role="alert"',''),('오류를 안 보임',A,'errorMessage === null ?','true ?'),
('폼의 단추가 제출하지 않음',A,"onConfirm ? 'button' : 'submit'","'button'"),
('보내는 동안 취소를 누를 수 있음',A,'disabled={isPending} ',''),('보내는 동안 확인을 또 누를 수 있음',A,'loading={isPending} ',''),
('취소가 안 이어짐',A,' onClick={onCancel}',''),
('로그아웃이 모든 기기에서',L,'action="logout"','action="logoutAll"'),('모든 기기가 이 기기만',L,'action="logoutAll"','action="logout"'),
('로그아웃 오류 문구가 다른 것',L,'errorMessageOf={() => t.settings.logout.error}','errorMessageOf={(error) => accountErrorMessage(error, t)}'),
('보내는 동안 시트가 닫힘',L,'    if (logout.isPending) return;\n',''),('닫아도 앞의 오류가 남음',L,'    logout.reset();\n',''),
('성공해도 시트가 안 닫힘',L,'{ onSuccess: () => setOpen(false) }','{}'),
('두 시트가 같은 열림을 씀',L,'openAtom={logoutAllConfirmationOpenAtom}','openAtom={useSettingsStore().logoutConfirmationOpenAtom}'),
('비밀번호 변경의 오류가 안 이어짐',C,'changePassword.isError ? accountErrorMessage(changePassword.error, t) : null','null'),
('비밀번호 변경의 대기가 안 이어짐',C,'isPending={isSubmitting}','isPending={false}'),
('계정 삭제의 경고가 바로 제출',X,"              onConfirm={() => setStep('confirm')}\n",''),
('계정 삭제의 오류가 안 이어짐',X,'deleteAccount.isError ? accountErrorMessage(deleteAccount.error, t) : null','null'),
]
