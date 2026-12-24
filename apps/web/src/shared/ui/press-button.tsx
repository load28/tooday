import { domAnimation, type HTMLMotionProps, LazyMotion, m } from 'framer-motion';

export type PressButtonProps = HTMLMotionProps<'button'>;

export function PressButton(props: PressButtonProps) {
  return (
    <LazyMotion features={domAnimation} strict>
      <m.button {...props} />
    </LazyMotion>
  );
}
