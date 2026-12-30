P='apps/web/src/shared/ui/press-button.tsx';C='apps/web/src/shared/ui/card.tsx';B='apps/web/src/shared/ui/button.tsx';R='apps/web/src/shared/ui/row.tsx'
TEST="cd apps/web; vitest run src/shared/ui"
MUTANTS=[('바꾸지 않음',P,'Press','Press'),('누를 때 스프링을 안 줌',P,"animate(pressedButton, pressed, transition)","animate(pressedButton, pressed)"),
('뗄 때 스프링을 안 줌',P,"animate(pressedButton, rest, transition)","animate(pressedButton, rest)"),
('뗄 때 한 번에 돌아옴',P,"animate(pressedButton, rest, transition)","animate(pressedButton, rest, { duration: 0 })"),
('Card의 --press-dim 처음 값이 없음',C,"    '--press-dim': 0,\n    position","    position"),
('Row의 --press-dim 처음 값이 없음',R,"    '--press-dim': 0,\n    position","    position"),
('누른 자식을 줄임',P,"if (isPrimaryPointer(event)) start(event.currentTarget, 'pointer')","if (isPrimaryPointer(event)) start(event.target as HTMLButtonElement, 'pointer')"),
('press만 의존(pressedButton 없앰, 같은 동작이어야 함)',P,"  }, [pressedButton, effect]);","  }, [press, effect]);"),
('부르는 쪽이 undefined를 준 tabIndex도 0(더 나은 쪽, 통과해야 함)',P,"tabIndex={effect ? 0 : undefined}\n      {...props}","{...props}\n      tabIndex={props.tabIndex ?? (effect ? 0 : undefined)}"),
]
