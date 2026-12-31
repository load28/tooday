import { animate, type DOMKeyframesDefinition, type Transition } from 'framer-motion/dom';
import { type ComponentPropsWithRef, useEffect, useState } from 'react';
import { isHeldEnter } from '@/shared/ui/held-enter';

export interface PressEffect {
  rest: DOMKeyframesDefinition;
  pressed: DOMKeyframesDefinition;
  transition: Transition;
}

export type PressButtonProps = ComponentPropsWithRef<'button'> & {
  effect: PressEffect | undefined;
};

interface Press {
  button: HTMLButtonElement;
  by: 'pointer' | 'key';
}

type PointerPress = Pick<PointerEvent, 'pointerType' | 'button' | 'isPrimary'>;

const isPrimaryPointer = ({ pointerType, button, isPrimary }: PointerPress) =>
  pointerType === 'mouse' ? button <= 0 : isPrimary;

function listenForRelease({ button, by }: Press, onRelease: () => void) {
  const listening = new AbortController();
  const options = { capture: true, signal: listening.signal };
  const onPointerEnd = (event: PointerEvent) => {
    if (isPrimaryPointer(event)) onRelease();
  };
  window.addEventListener('pointerup', onPointerEnd, options);
  window.addEventListener('pointercancel', onPointerEnd, options);
  if (by === 'key') {
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Enter') onRelease();
    };
    window.addEventListener('keyup', onKeyUp, options);
    button.addEventListener('blur', onRelease, options);
  }
  return () => listening.abort();
}

export function PressButton({ effect, onPointerDown, onKeyDown, ...props }: PressButtonProps) {
  const [press, setPress] = useState<Press | null>(null);

  const start = (button: HTMLButtonElement, by: Press['by']) => {
    if (!button.disabled) setPress((current) => current ?? { button, by });
  };

  useEffect(() => {
    if (press) return listenForRelease(press, () => setPress(null));
  }, [press]);

  useEffect(() => {
    if (!press || !effect) return;
    const { button } = press;
    const { rest, pressed, transition } = effect;
    animate(button, pressed, transition);
    return () => {
      animate(button, rest, transition);
    };
  }, [press, effect]);

  return (
    <button
      tabIndex={effect ? 0 : undefined}
      {...props}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (isPrimaryPointer(event)) start(event.currentTarget, 'pointer');
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (isHeldEnter(event)) event.preventDefault();
        else if (event.key === 'Enter') start(event.currentTarget, 'key');
      }}
    />
  );
}
