U='apps/web/src/shared/ui/';P=U+'press-button.tsx'
TEST="cd apps/web && bunx --no-install vitest run src/shared/ui"
LM="    <LazyMotion features={domAnimation} strict>\n      <m.button {...props} />\n    </LazyMotion>"
IMP="import { domAnimation, type HTMLMotionProps, LazyMotion, m } from 'framer-motion';"
MUTANTS=[
('1 기능을 안 넘김',P,"features={domAnimation}","features={{} as typeof domAnimation}"),
('2 LazyMotion을 뺌',P,LM,"    <m.button {...props} />"),
('3 속성을 안 넘김',P,"<m.button {...props} />","<m.button type={props.type} />"),
('4 motion으로 되돌림(strict)',P,[(IMP,IMP.replace('LazyMotion, m }','LazyMotion, motion }')),("<m.button {...props} />","<motion.button {...props} />")],None),
('5 Button: whileTap을 뺌',U+'button.tsx',"whileTap={isLoading ? undefined : { scale: PRESS_SCALE }}",""),
('6 Button: 로딩 중에도 줄어듦',U+'button.tsx',"isLoading ? undefined : { scale: PRESS_SCALE }","{ scale: PRESS_SCALE }"),
('7 Button: 다른 크기',U+'button.tsx',"PRESS_SCALE = 0.97","PRESS_SCALE = 0.9"),
('8 Card: whileTap을 뺌',U+'card.tsx',"whileTap={{ '--press-dim': 1 }}",""),
('9 Row: whileTap을 뺌',U+'row.tsx',"whileTap={{ '--press-dim': 1 }}",""),
('10 Card: initial을 뺌',U+'card.tsx',"initial={{ '--press-dim': 0 }}",""),
('11 Row: initial을 뺌',U+'row.tsx',"initial={{ '--press-dim': 0 }}",""),
('12 domMax로 바꿈',P,[(IMP,IMP.replace('domAnimation','domMax')),("features={domAnimation}","features={domMax}")],None),
('13 strict를 빼고 motion으로',P,[(IMP,IMP.replace('LazyMotion, m }','LazyMotion, motion }')),(" strict>",">"),("<m.button {...props} />","<motion.button {...props} />")],None),
('14 LazyMotion 없이 motion으로',P,[(IMP,"import { type HTMLMotionProps, motion } from 'framer-motion';"),(LM,"    <motion.button {...props} />")],None),
('15 누름만 뺀 기능',P,"features={domAnimation}","features={(({ tap: _, ...rest }) => rest)(domAnimation as unknown as Record<string, object>) as unknown as typeof domAnimation}"),
('16 애니메이션만 뺀 기능',P,"features={domAnimation}","features={(({ animation: _, ...rest }) => rest)(domAnimation as unknown as Record<string, object>) as unknown as typeof domAnimation}"),
('17 비동기로 받음',P,"features={domAnimation}","features={() => new Promise<typeof domAnimation>((resolve) => setTimeout(() => resolve(domAnimation), 2000))}"),
('18 Card: 딤이 절반',U+'card.tsx',"whileTap={{ '--press-dim': 1 }}","whileTap={{ '--press-dim': 0.5 }}"),
('19 Row: 크기도 줄어듦',U+'row.tsx',"whileTap={{ '--press-dim': 1 }}","whileTap={{ '--press-dim': 1, scale: 0.97 }}"),
('20 strict만 뺌(혼자서는 같은 동작)',P," strict>",">"),
]
