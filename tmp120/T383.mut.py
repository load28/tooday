B='apps/web/src/shared/ui/base-button.tsx';P='apps/web/src/shared/ui/press-button.tsx';H='apps/web/src/shared/ui/held-enter.ts'
TEST='cd apps/web; vitest run src/shared/ui src/features src/app/new-task-leave.test.tsx'
MUTANTS=[('바꾸지 않음',H,"key === 'Enter' && repeat","key === 'Enter' && repeat"),
('BaseButton만 고침',P,"if (isHeldEnter(event)) event.preventDefault();\n        else if","if"),
('PressButton만 고침',B,"if (isHeldEnter(event)) event.preventDefault();",""),
('누름은 막고 효과는 시작',P,"event.preventDefault();\n        else if","event.preventDefault();\n        if"),
('효과만 막고 누름은 안 막음',P,"if (isHeldEnter(event)) event.preventDefault();\n        else if (event.key === 'Enter')","if (event.key === 'Enter' && !event.repeat)"),
('모든 Enter를 막음',H,"key === 'Enter' && repeat","key === 'Enter'"),
('되풀이된 모든 키를 막음',H,"key === 'Enter' && repeat","repeat"),
('부르는 쪽의 처리를 안 부름(BaseButton)',B,"onKeyDown?.(event);",""),
('부르는 쪽의 처리를 안 부름(PressButton)',P,"onKeyDown?.(event);",""),
('전파를 막음',B,"event.preventDefault();","event.stopPropagation();"),
]
