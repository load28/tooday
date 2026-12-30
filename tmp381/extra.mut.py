P='apps/web/src/shared/ui/press-button.tsx';C='apps/web/src/shared/ui/card.tsx';B='apps/web/src/shared/ui/button.tsx';R='apps/web/src/shared/ui/row.tsx'
TEST="cd apps/web; vitest run src/shared/ui"
MUTANTS=[('바꾸지 않음',P,'Press','Press'),
('누를 때 스프링을 안 줌',P,"animate(button, pressed, transition)","animate(button, pressed)"),
('뗄 때 스프링을 안 줌',P,"animate(button, rest, transition)","animate(button, rest)"),
('뗄 때 한 번에 돌아옴',P,"animate(button, rest, transition)","animate(button, rest, { duration: 0 })"),
('누를 때 한 번에 감',P,"animate(button, pressed, transition)","animate(button, pressed, { duration: 0 })"),
('누른 자식을 줄임',P,"if (isPrimaryPointer(event)) start(event.currentTarget, 'pointer')","if (isPrimaryPointer(event)) start(event.target as HTMLButtonElement, 'pointer')"),
('오른쪽 단추도 누름(마우스)',P,"pointerType === 'mouse' ? button <= 0 : isPrimary","pointerType === 'mouse' || isPrimary"),
('blur에서 1초 늦게 돌아옴',P,"button.addEventListener('blur', onRelease, options)","button.addEventListener('blur', () => setTimeout(onRelease, 1000), options)"),
('효과가 있는 동안 press만 봄',P,"  }, [press, effect]);","  }, [press]);"),
]
