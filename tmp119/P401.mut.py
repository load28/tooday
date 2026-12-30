P='apps/web/src/shared/ui/press-button.tsx'
TEST='cd apps/web; vitest run src/shared/ui'
src=open(P).read() if __import__('os').path.exists(P) else ''
H="export type PressEffect = any; export type PressButtonProps = any;\n"
B="""export function PressButton({ effect, ...props }: any) {
  return <motion.button {...props} initial={effect?.rest} whileTap={effect?.pressed} transition={effect?.transition} />;
}
"""
MUTANTS=[('바꾸지 않음',P,'capture: true','capture: true'),
('motion.button으로 되돌림',P,src,"import { motion } from 'framer-motion';\n"+H+B),
('domMax로 되돌림',P,src,"import { domMax, LazyMotion, m } from 'framer-motion';\n"+H+B.replace('<motion.button','<LazyMotion features={domMax} strict><m.button').replace('/>;','/></LazyMotion>;')),
('전체를 싣기만 함',P,"import { type Comp","import { motion } from 'framer-motion';\n(globalThis as any).keep = motion;\nimport { type Comp"),
]
