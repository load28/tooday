import re
exec(open('tmp119/P401.mut.py').read())
MUTANTS=[MUTANTS[1],('태그만 motion.button으로',P,src,src.replace("import { animate,","import { motion } from 'framer-motion';\nimport { animate,",1).replace("    <button\n","    <motion.button\n").replace("{...props}","{...(props as any)}"))]
