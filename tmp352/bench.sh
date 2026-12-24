for k in motion press; do
cat > apps/web/src/tmp352-$k.tsx <<X
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
$( [ $k = motion ] && echo "import { motion } from 'framer-motion'; const B = motion.button;" || echo "import { PressButton as B } from '@/shared/ui/press-button';" )
const App = ({ n, s }: { n: number; s: string }) => <>{Array.from({ length: n }, (_, i) => <B key={i} type="button" initial={{ '--press-dim': 0 } as never} whileTap={{ '--press-dim': 1 } as never} transition={{ type: 'spring', stiffness: 700, damping: 42, mass: 0.5 }} title={s}>업무</B>)}</>;
(window as any).bench = async (n: number) => {
  const host = document.body.appendChild(document.createElement('div')); const root = createRoot(host); const t = [performance.now()];
  flushSync(() => root.render(<App n={n} s="a" />)); t.push(performance.now());
  flushSync(() => root.render(<App n={n} s="b" />)); t.push(performance.now());
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
  const u = performance.now(); flushSync(() => root.unmount()); const e = performance.now(); host.remove();
  return [t[1]! - t[0]!, t[2]! - t[1]!, e - u];
};
X
done
bun tmp352/bench.ts; rm apps/web/src/tmp352-*
