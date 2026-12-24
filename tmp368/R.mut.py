U='apps/web/src/shared/ui/';P=U+'press-button.tsx'
TEST="cd apps/web && ./node_modules/.bin/vitest run src/shared/ui"
IMP="import { domAnimation, type HTMLMotionProps, LazyMotion, m } from 'framer-motion';"
G="features={domAnimation}"
MUTANTS=[
('strict만 뺌',P," strict>",">"),
('domMin으로 바꿈',P,[(IMP,IMP.replace('domAnimation','domMin')),(G,"features={domMin}")],None),
('레이아웃만 더 실음',P,[(IMP,IMP.replace('domAnimation','domAnimation, domMax')),(G,"features={{ ...domAnimation, layout: (domMax as unknown as Record<string, object>).layout } as typeof domAnimation}")],None),
('끌기만 더 실음',P,[(IMP,IMP.replace('domAnimation','domAnimation, domMax')),(G,"features={{ ...domAnimation, drag: (domMax as unknown as Record<string, object>).drag } as typeof domAnimation}")],None),
('onClick을 안 넘김',P,"<m.button {...props} />","<m.button {...props} onClick={undefined} />"),
('children을 안 넘김',P,"<m.button {...props} />","<m.button {...props}>{null}</m.button>"),
('whileTap을 안 넘김',P,"<m.button {...props} />","<m.button {...props} whileTap={undefined} />"),
('initial을 안 넘김',P,"<m.button {...props} />","<m.button {...props} initial={undefined} />"),
('transition을 안 넘김',P,"<m.button {...props} />","<m.button {...props} transition={undefined} />"),
('아주 느린 효과',P,"<m.button {...props} />","<m.button {...props} transition={{ duration: 5 }} />"),
('style을 안 넘김',P,"<m.button {...props} />","<m.button {...props} style={undefined} className={undefined} />"),
('ref를 버림',P,"<m.button {...props} />","<m.button {...props} ref={undefined} />"),
('m.div로 그림',P,"<m.button {...props} />","{(<m.div {...(props as object)} />)}"),
('뗄 때 안 돌아옴(animate 고정)',P,"<m.button {...props} />","<m.button {...props} onTap={undefined} whileHover={props.whileTap} />"),
('초기 애니메이션 끔',P,"<m.button {...props} />","<m.button {...props} initial={false} />"),
('Button 로딩 조건을 뒤집음',U+'button.tsx',"isLoading ? undefined : { scale: PRESS_SCALE }","isLoading ? { scale: PRESS_SCALE } : undefined"),
('Button도 어두워짐',U+'button.tsx',"{ scale: PRESS_SCALE }","{ scale: PRESS_SCALE, '--press-dim': 1 }"),
('Card transition 없음',U+'card.tsx',"transition={PRESS_DIM}",""),
('Row transition 없음',U+'row.tsx',"transition={PRESS_DIM}",""),
('Button transition 없음',U+'button.tsx',"transition={PRESS_SPRING}",""),
]
