// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { PressButton } from '@/shared/ui/press-button';
import { Row } from '@/shared/ui/row';

afterEach(cleanup);

const renderButton = (ui: ReactElement) => {
  render(<I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>{ui}</I18nProvider>);
  return screen.getByRole('button');
};

const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 600)));

const press = async (button: HTMLElement) => {
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, button: 0 }));
  await settled();
};
const release = async (button: HTMLElement) => {
  button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, button: 0 }));
  await settled();
};

describe('누르는 동안의 효과 (T352)', () => {
  it('Button은 줄어들고, 떼면 돌아온다', async () => {
    const button = renderButton(<Button>저장</Button>);
    await press(button);
    expect(button.style.transform).toBe('scale(0.97)');
    await release(button);
    expect(button.style.transform).toBe('none');
  });

  it('로딩 중인 Button은 줄어들지 않는다', async () => {
    const button = renderButton(<Button loading>저장</Button>);
    await press(button);
    expect(button.style.transform).toBe('');
  });

  it.each([
    { name: 'Card', ui: <Card interactive>업무</Card> },
    { name: 'Row', ui: <Row interactive>업무</Row> },
  ])('$name: 크기는 그대로 두고 어두워졌다가, 떼면 돌아온다', async ({ ui }) => {
    const button = renderButton(ui);
    expect(button.style.getPropertyValue('--press-dim')).toBe('0');
    await press(button);
    expect(Number(button.style.getPropertyValue('--press-dim'))).toBeCloseTo(1);
    expect(button.style.transform).toBe('');
    await release(button);
    expect(Number(button.style.getPropertyValue('--press-dim'))).toBeCloseTo(0);
  });

  it('끌기 기능은 싣지 않는다', async () => {
    const button = renderButton(<PressButton drag>업무</PressButton>);
    await press(button);
    button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, isPrimary: true, buttons: 1, clientX: 100 }));
    await settled();
    expect(button.style.transform).toBe('');
  });
});
