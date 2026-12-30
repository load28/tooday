P='apps/web/src/shared/ui/press-button.tsx';C='apps/web/src/shared/ui/card.tsx';B='apps/web/src/shared/ui/button.tsx';R='apps/web/src/shared/ui/row.tsx'
TEST="cd apps/web; vitest run src/shared/ui"
import os
_src=open(P).read() if os.path.exists(P) else ''
TAG_OLD=(_src,_src.replace("import { animate,","import { animate, motion,").replace("'framer-motion/dom'","'framer-motion'").replace("<button","<motion.button").replace("{...props}","{...(props as object)}"))
TAG_NEW=None
WHOLE_OLD=(_src,"""import { motion } from 'framer-motion';
export type PressEffect = any; export type PressButtonProps = any;
export function PressButton({ effect, ...props }: any) {
  return <motion.button {...props} initial={effect?.rest} whileTap={effect?.pressed} transition={effect?.transition} />;
}
""")
WHOLE=None
MUTANTS=[('바꾸지 않음',P,'framer-motion/dom','framer-motion/dom'),
('pointerup을 안 들음',P,"  window.addEventListener('pointerup', onPointerEnd, options);\n",""),
('pointercancel을 안 들음',P,"  window.addEventListener('pointercancel', onPointerEnd, options);\n",""),
('단추에서만 뗌을 들음',P,"window.addEventListener('pointerup'","button.addEventListener('pointerup'"),
('capture로 안 들음',P,"{ capture: true, signal: listening.signal }","{ signal: listening.signal }"),
('blur를 안 들음',P,"    button.addEventListener('blur', onRelease, options);\n",""),
('keyup을 안 들음',P,"    window.addEventListener('keyup', onKeyUp, options);\n",""),
('keyup을 단추에서만 들음',P,"window.addEventListener('keyup'","button.addEventListener('keyup'"),
('손가락 누름도 keyup·blur에서 끝남',P,"if (by === 'key') {","if (by) {"),
('어느 키든 떼면 끝',P,"if (event.key === 'Enter') onRelease();","onRelease();"),
('어느 키든 누름',P,"if (event.key === 'Enter') start","start"),
('Enter를 안 들음',P,"        if (event.key === 'Enter') start(event.currentTarget, 'key');\n",""),
('어느 포인터든 누름',P,"if (isPrimaryPointer(event)) start","start"),
('어느 포인터든 떼면 끝',P,"if (isPrimaryPointer(event)) onRelease();","onRelease();"),
('마우스도 isPrimary만 봄',P,"pointerType === 'mouse' ? button <= 0 : isPrimary","isPrimary"),
('disabled를 안 봄',P,"if (!button.disabled) setPress","setPress"),
('누르는 중의 누름이 앞의 것을 바꿈',P,"current ?? { button, by }","({ button, by })"),
('리스너가 남음',P,"return () => listening.abort();","return () => {};"),
('떼도 안 돌아옴',P,"      animate(button, rest, transition);\n",""),
('로딩이 시작돼도 안 돌아옴',P,"  }, [press, effect]);","  }, [press]);"),
('부르는 쪽 onKeyDown을 안 부름',P,"        onKeyDown?.(event);\n",""),
('부르는 쪽 onPointerDown을 안 부름',P,"        onPointerDown?.(event);\n",""),
('누를 때 스프링을 안 줌',P,"animate(button, pressed, transition)","animate(button, pressed)"),
('뗄 때 스프링을 안 줌',P,"animate(button, rest, transition)","animate(button, rest)"),
('누를 때 한 번에 바뀜',P,"animate(button, pressed, transition)","animate(button, pressed, { duration: 0 })"),
('뗄 때 한 번에 바뀜',P,"animate(button, rest, transition)","animate(button, rest, { duration: 0 })"),
('누른 자식을 줄임',P,"start(event.currentTarget, 'pointer')","start(event.target as HTMLButtonElement, 'pointer')"),
('[비교] 태그만 motion.button으로',P,TAG_OLD,TAG_NEW),
('[비교] whileTap까지 motion.button으로',P,WHOLE_OLD,WHOLE),
('main처럼 단추마다 m.button',P,None,None),
('tabindex가 없음',P,"tabIndex={effect ? 0 : undefined}",""),
('tabindex를 늘 줌',P,"tabIndex={effect ? 0 : undefined}","tabIndex={0}"),
('tabindex를 못 바꿈',P,"      tabIndex={effect ? 0 : undefined}\n      {...props}\n","      {...props}\n      tabIndex={effect ? 0 : undefined}\n"),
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
import os
src=open(P).read() if os.path.exists(P) else ''
MUTANTS=[(n,f,src,MAIN) if o is None else (n,f,o,w) for n,f,o,w in MUTANTS]
