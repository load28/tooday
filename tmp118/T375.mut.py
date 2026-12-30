F='apps/web/src/shared/form-text-field.tsx';A='apps/web/src/features/auth/';P='apps/web/src/features/projects/new-project-sheet.tsx'
TEST='cd apps/web; tsc --noEmit > /tmp/t 2>&1 || { sed "s/^/ FAIL tsc /" /tmp/t | head -2; [ -z "$ONLY_TESTS" ] && exit 1; }; vitest run src/shared/form-text-field.test.tsx'
MUTANTS=[('바꾸지 않음',F,'field.handleBlur','field.handleBlur'),
('떠날 때를 안 알림',F,'      onBlur={field.handleBlur}\n',''),
('오류를 안 보임',F,'      error={fieldErrorMessage(field.state.meta.errors, messages)}\n',''),
('아무 칸이나 받음',F,'handleChange: (value: string) => void','handleChange: (value: never) => void'),
]
