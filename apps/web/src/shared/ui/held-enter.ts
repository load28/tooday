import type { KeyboardEvent } from 'react';

export const isHeldEnter = ({ key, repeat }: Pick<KeyboardEvent, 'key' | 'repeat'>): boolean => key === 'Enter' && repeat;
