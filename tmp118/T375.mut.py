F='apps/web/src/shared/form-text-field.tsx';A='apps/web/src/features/auth/';P='apps/web/src/features/projects/new-project-sheet.tsx'
TEST='cd apps/web; tsc --noEmit > /tmp/t 2>&1 || { sed "s/^/ FAIL tsc /" /tmp/t | head -2; [ -z "$ONLY_TESTS" ] && exit 1; }; vitest run src/shared src/features/auth src/features/projects src/app'
MUTANTS=[('바꾸지 않음',F,'field.handleBlur','field.handleBlur'),
('떠날 때를 안 알림',F,'      onBlur={field.handleBlur}\n',''),
('오류를 안 보임',F,'      error={fieldErrorMessage(field.state.meta.errors, messages)}\n',''),
('화면의 문구를 안 씀',F,'fieldErrorMessage(field.state.meta.errors, messages)','fieldErrorMessage(field.state.meta.errors)'),
('값을 안 넣음',F,'      onChange={(event) => field.handleChange(event.currentTarget.value)}\n','      onChange={() => {}}\n'),
('속성을 안 전함',F,'      {...textField}\n','      label={textField.label}\n'),
('아무 칸이나 받음',F,'handleChange: (value: string) => void','handleChange: (value: never) => void'),
('비밀번호 문구가 바뀜',A+'settings-security.tsx','messages={messages.newPassword}','messages={messages.currentPassword}'),
('가입 이름의 문구가 바뀜',A+'signup-screen.tsx','messages={messages.name}','messages={messages.email}'),
('로그인 문구가 빠짐',A+'login-screen.tsx','messages={messages.password}','messages={undefined}'),
('프로젝트 문구가 빠짐',P,'                messages={messages.name}\n'.replace('                ','              '),''),
]
