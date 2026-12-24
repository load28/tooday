U='apps/web/src/shared/ui/';P=U+'press-button.tsx'
TEST="cd apps/web && bunx --no-install vitest run src/shared/ui"
MUTANTS=[
('기능을 안 넘김',P,"features={domAnimation}","features={{} as typeof domAnimation}"),
('LazyMotion을 뺌',P,"    <LazyMotion features={domAnimation} strict>\n      <m.button {...props} />\n    </LazyMotion>","    <m.button {...props} />"),
('속성을 안 넘김',P,"<m.button {...props} />","<m.button type={props.type} />"),
('motion으로 되돌림(strict)',P,"<m.button {...props} />","<motion.button {...props} />"),
('Button: whileTap을 뺌',U+'button.tsx',"whileTap={isLoading ? undefined : { scale: PRESS_SCALE }}",""),
('Button: 로딩 중에도 줄어듦',U+'button.tsx',"isLoading ? undefined : { scale: PRESS_SCALE }","{ scale: PRESS_SCALE }"),
('Button: 다른 크기',U+'button.tsx',"PRESS_SCALE = 0.97","PRESS_SCALE = 0.9"),
('Card: whileTap을 뺌',U+'card.tsx',"whileTap={{ '--press-dim': 1 }}",""),
('Row: whileTap을 뺌',U+'row.tsx',"whileTap={{ '--press-dim': 1 }}",""),
('Card: initial을 뺌',U+'card.tsx',"initial={{ '--press-dim': 0 }}",""),
('Row: initial을 뺌',U+'row.tsx',"initial={{ '--press-dim': 0 }}",""),
]
