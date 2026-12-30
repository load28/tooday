P='apps/web/src/shared/ui/press-button.tsx';C='apps/web/src/shared/ui/card.tsx';B='apps/web/src/shared/ui/button.tsx';R='apps/web/src/shared/ui/row.tsx'
TEST='cd apps/web; vitest run src/shared/ui'
MUTANTS=[('바꾸지 않음',P,'heldButtons.add(button);','heldButtons.add(button);'),
('pointercancel을 안 들음',P,"['pointerup', 'pointercancel']","['pointerup']"),
('단추에서만 뗌을 들음',P,"target: window","target: event.currentTarget"),
('blur를 안 들음',P,"['keyup', 'blur']","['keyup']"),
('어느 키든 떼면 끝',P,"ending.type === 'blur' || (ending as KeyboardEvent).key === 'Enter'","true"),
('어느 키든 누름',P,"if (event.key !== 'Enter') return;",""),
('Enter를 안 들음',P,"if (event.key !== 'Enter') return;","return;"),
('어느 포인터든 누름',P,"if (!isPrimaryPointer(event)) return;",""),
('어느 포인터든 떼면 끝',P,"isPrimaryPointer(ending as PointerEvent)","true"),
('disabled를 안 봄',P,"button.disabled || ",""),
('누르는 중을 안 기억',P," || heldButtons.has(button)",""),
('떼도 누르는 중으로 남음',P,"    heldButtons.delete(button);\n",""),
('떼도 리스너가 남음',P,"    for (const ending of endings) target.removeEventListener(ending, release);\n",""),
('떼도 안 돌아옴',P,"    animate(button, rest, transition);\n",""),
('main처럼 단추마다 m.button',P,None,None),
('로딩 중에도 줄어듦',B,"isLoading ? undefined : PRESS_SHRINK","PRESS_SHRINK"),
('딤이 절반',C,"pressed: { '--press-dim': 1 }","pressed: { '--press-dim': 0.5 }"),
('Row에 효과 없음',R,"effect={PRESS_DIM}","effect={undefined}"),
]
MAIN="""import { domAnimation, LazyMotion, m } from 'framer-motion';
export type PressEffect = any; export type PressButtonProps = any;
export function PressButton({ effect, ...props }: any) {
  return <LazyMotion features={domAnimation} strict><m.button {...props} initial={effect?.rest} whileTap={effect?.pressed} transition={effect?.transition} /></LazyMotion>;
}
"""
import re
src=open(P).read() if __import__('os').path.exists(P) else ''
MUTANTS=[(n,f,src,MAIN) if o is None else (n,f,o,w) for n,f,o,w in MUTANTS]
