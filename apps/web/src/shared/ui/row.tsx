import * as stylex from '@stylexjs/stylex';
import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import { PressButton, type PressButtonProps, type PressEffect } from '@/shared/ui/press-button';
import type { ControlSx } from '@/styles/sx';
import { anim, color, shadow, size as sizeVars, space } from '@/styles/tokens.stylex';

// TDS식 press 딤 — PressButton이 --press-dim(0↔1)을 스프링 구동해 ::before 딤 opacity를 애니메이션한다.
const PRESS_DIM: PressEffect = {
  rest: { '--press-dim': 0 },
  pressed: { '--press-dim': 1 },
  transition: { type: 'spring', stiffness: 700, damping: 42, mass: 0.5 },
};

const base = stylex.create({
  root: {
    display: 'flex',
    alignItems: 'center',
    gap: space.xl,
    minWidth: 0,
    width: '100%',
    color: color.text,
    textAlign: 'left',
    transitionProperty: 'background-color',
    transitionTimingFunction: anim.easingExit,
    transitionDuration: {
      default: anim.durationFast,
      ':not(:disabled):active': '0ms',
      ':not(:disabled)[data-pressed="true"]': '0ms',
    },
  },
  interactive: {
    '--press-dim': 0,
    position: 'relative',
    cursor: 'pointer',
    WebkitTapHighlightColor: 'transparent',
    touchAction: 'manipulation',
    userSelect: 'none',
    outline: { default: null, ':is(:focus-visible, [data-focus-visible])': 'none' },
    boxShadow: { default: null, ':is(:focus-visible, [data-focus-visible])': shadow.focus },
    // press 딤 — PressButton이 --press-dim으로 opacity를 스프링 구동한다(TDS와 동형).
    '::before': {
      content: '""',
      position: 'absolute',
      inset: 0,
      pointerEvents: 'none',
      borderRadius: 'inherit',
      backgroundColor: color.statePressed,
      opacity: 'var(--press-dim, 0)',
    },
  },
  slotLeading: { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center' },
  slotContent: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: '0%',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: space['2xs'],
    justifyContent: 'center',
  },
  slotTrailing: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    display: 'flex',
    alignItems: 'center',
    gap: space.md,
    color: color.textTertiary,
  },
});

const densities = stylex.create({
  compact: { paddingInline: space.xl, paddingBlock: space.md, minHeight: sizeVars.tap },
  comfortable: { paddingInline: space['2xl'], paddingBlock: space.xl, minHeight: sizeVars.tapLg },
  spacious: { paddingInline: space['2xl'], paddingBlock: space['2xl'], minHeight: sizeVars.tapXl },
});

const aligns = stylex.create({
  center: { alignItems: 'center' },
  start: { alignItems: 'flex-start' },
});

const insets = stylex.create({
  none: {},
  flush: { paddingInline: 0 },
});

type RowBase = {
  density?: keyof typeof densities;
  align?: keyof typeof aligns;
  inset?: keyof typeof insets;
  interactive?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  sx?: ControlSx;
  children?: ReactNode;
};

type RowProps<T extends ElementType> = RowBase & { as?: T } & Omit<
    ComponentPropsWithoutRef<T>,
    keyof RowBase | 'as' | 'className' | 'style'
  >;

export function Row<T extends ElementType = 'div'>(props: RowProps<T>) {
  const {
    as,
    density = 'comfortable',
    align = 'center',
    inset = 'none',
    interactive,
    leading,
    trailing,
    sx,
    children,
    ...rest
  } = props;
  const styleProps = stylex.props(
    base.root,
    densities[density],
    aligns[align],
    interactive && base.interactive,
    insets[inset],
    sx,
  );
  const slots = (
    <>
      {leading != null ? <div {...stylex.props(base.slotLeading)}>{leading}</div> : null}
      <div {...stylex.props(base.slotContent)}>{children}</div>
      {trailing != null ? <div {...stylex.props(base.slotTrailing)}>{trailing}</div> : null}
    </>
  );

  // interactive 로우는 항상 버튼 — Framer Motion으로 press 딤을 스프링 구동(TDS와 동일한 방식).
  if (interactive) {
    return (
      <PressButton type="button" {...(rest as Omit<PressButtonProps, 'effect'>)} effect={PRESS_DIM} {...styleProps}>
        {slots}
      </PressButton>
    );
  }

  const Tag = (as ?? 'div') as ElementType;
  const isButton = Tag === 'button';
  return (
    <Tag {...(isButton ? { type: 'button' } : null)} {...rest} {...styleProps}>
      {slots}
    </Tag>
  );
}
