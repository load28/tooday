// @vitest-environment jsdom
import { ToggleGroup } from '@ark-ui/react/toggle-group';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { BaseButton } from '@/shared/ui/base-button';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Input } from '@/shared/ui/input';
import { Row } from '@/shared/ui/row';

afterEach(cleanup);

const onKeyDown = vi.fn();

const BUTTONS = [
  { name: 'BaseButton', ui: <BaseButton onKeyDown={onKeyDown}>누름</BaseButton> },
  { name: 'Button', ui: <Button onKeyDown={onKeyDown}>누름</Button> },
  {
    name: '링크가 된 Button',
    ui: (
      <Button asChild onKeyDown={onKeyDown}>
        <a href="/today">누름</a>
      </Button>
    ),
  },
  {
    name: 'Card',
    ui: (
      <Card as="button" interactive onKeyDown={onKeyDown}>
        누름
      </Card>
    ),
  },
  {
    name: 'Row',
    ui: (
      <Row as="button" interactive onKeyDown={onKeyDown}>
        누름
      </Row>
    ),
  },
  {
    name: 'ToggleGroup 안의 BaseButton',
    ui: (
      <ToggleGroup.Root>
        <ToggleGroup.Item value="a" asChild>
          <BaseButton onKeyDown={onKeyDown}>누름</BaseButton>
        </ToggleGroup.Item>
      </ToggleGroup.Root>
    ),
  },
];

describe.each(BUTTONS)('누르고 있는 Enter (T383): $name', ({ ui }) => {
  const keyDown = (key: string, repeat: boolean) => {
    render(<I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>{ui}</I18nProvider>);
    const button = screen.getByText('누름').closest('button, a') as HTMLElement;
    const event = createEvent.keyDown(button, { key, repeat });
    onKeyDown.mockClear();
    fireEvent(button, event);
    return event;
  };

  it('되풀이된 Enter는 브라우저가 클릭으로 바꾸지 못하게 막고, 부르는 쪽의 처리는 부른다', () => {
    expect(keyDown('Enter', true).defaultPrevented).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it.each([
    { key: 'Enter', repeat: false },
    { key: ' ', repeat: true },
    { key: 'Tab', repeat: true },
  ])('다른 키와 처음 누른 Enter는 그대로 둔다: "$key" 되풀이 $repeat', ({ key, repeat }) => {
    expect(keyDown(key, repeat).defaultPrevented).toBe(false);
  });
});

describe('누르고 있는 Enter (T389): 글자 칸', () => {
  const onCompositionEnd = vi.fn();

  const renderInput = () => {
    onKeyDown.mockClear();
    onCompositionEnd.mockClear();
    render(<Input aria-label="이름" onKeyDown={onKeyDown} onCompositionEnd={onCompositionEnd} />);
    const input = screen.getByLabelText('이름');
    return {
      isBlocked: (init: KeyboardEventInit) => !fireEvent.keyDown(input, init),
      endComposition: () => fireEvent.compositionEnd(input),
    };
  };

  const ENTER = { key: 'Enter' };
  const HELD_ENTER = { key: 'Enter', repeat: true };

  it('되풀이된 Enter는 폼을 다시 제출하지 못하게 막고, 부르는 쪽의 처리는 부른다', () => {
    const { isBlocked } = renderInput();
    expect([ENTER, HELD_ENTER, HELD_ENTER].map(isBlocked)).toEqual([false, true, true]);
    expect(onKeyDown).toHaveBeenCalledTimes(3);
  });

  it('다른 곳에서 누른 채 들어온 Enter도 막는다', () => {
    expect(renderInput().isBlocked(HELD_ENTER)).toBe(true);
  });

  it.each(['a', 'Backspace', 'ArrowLeft'])('다른 키의 되풀이는 그대로 둔다: %s', (key) => {
    expect(renderInput().isBlocked({ key, repeat: true })).toBe(false);
  });

  it('조합을 확정한 Enter가 되풀이로 다시 오면 한 번은 제출하게 두고, 그 뒤는 막는다', () => {
    const { isBlocked, endComposition } = renderInput();
    isBlocked({ key: 'Process', isComposing: true });
    endComposition();
    expect(onCompositionEnd).toHaveBeenCalledTimes(1);
    expect([HELD_ENTER, HELD_ENTER, HELD_ENTER].map(isBlocked)).toEqual([false, true, true]);
  });

  it.each([
    ['새로 누른 Enter', ENTER],
    ['다른 키', { key: 'a' }],
  ])('조합이 다른 까닭으로 끝났으면, %s 다음에 되풀이된 Enter는 막는다', (_name, next) => {
    const { isBlocked, endComposition } = renderInput();
    endComposition();
    expect([next, HELD_ENTER].map(isBlocked)).toEqual([false, true]);
  });
});
