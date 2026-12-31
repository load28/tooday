U='apps/web/src/shared/ui/'
I,H=U+'input.tsx',U+'held-enter.ts'
TEST='cd apps/web && vitest run src/shared/ui src/features/auth src/features/projects src/features/tasks'
B="        if (isHeldEnter(event)) event.preventDefault();"
MUTANTS=[
('고침을 뺌',I,B,''),
('모든 Enter를 막음',I,B,"        if (event.key === 'Enter') event.preventDefault();"),
('되풀이된 모든 키를 막음',I,B,"        if (event.repeat) event.preventDefault();"),
('전파만 막음',I,B,"        if (isHeldEnter(event)) event.stopPropagation();"),
('부르는 쪽의 처리를 안 부름',I,"        onKeyDown?.(event);\n",''),
('되풀이된 것은 부르는 쪽에 안 알림',I,"        onKeyDown?.(event);\n        if (isHeldEnter(event)) event.preventDefault();","        if (isHeldEnter(event)) event.preventDefault();\n        else onKeyDown?.(event);"),
('부르는 쪽이 덮어씀',I,"      {...rest}\n      onKeyDown={(event) => {\n        onKeyDown?.(event);\n        if (isHeldEnter(event)) event.preventDefault();\n      }}","      onKeyDown={(event) => {\n        if (isHeldEnter(event)) event.preventDefault();\n      }}\n      {...rest}\n      {...(onKeyDown && { onKeyDown })}"),
]
