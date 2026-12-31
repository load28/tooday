import type { KeyboardEvent, KeyboardEventHandler } from 'react';

export const isHeldEnter = ({ key, repeat }: Pick<KeyboardEvent, 'key' | 'repeat'>): boolean => key === 'Enter' && repeat;

export const ignoreHeldEnter =
  <T extends Element>(onKeyDown: KeyboardEventHandler<T> | undefined): KeyboardEventHandler<T> =>
  (event) => {
    onKeyDown?.(event);
    if (isHeldEnter(event)) event.preventDefault();
  };
