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

const onKeyDown = vi.fn(({ defaultPrevented }: { defaultPrevented: boolean }) => defaultPrevented);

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

  it('되풀이된 Enter는 브라우저가 클릭으로 바꾸지 못하게 막고, 부르는 쪽의 처리는 그보다 먼저 부른다', () => {
    expect(keyDown('Enter', true).defaultPrevented).toBe(true);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    expect(onKeyDown).toHaveReturnedWith(false);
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
  const keyDown = (key: string, repeat: boolean) => {
    render(<Input aria-label="이름" onKeyDown={onKeyDown} />);
    const input = screen.getByLabelText('이름');
    const event = createEvent.keyDown(input, { key, repeat });
    onKeyDown.mockClear();
    fireEvent(input, event);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
    return event;
  };

  it('되풀이된 Enter는 폼을 다시 제출하지 못하게 막고, 부르는 쪽의 처리는 그보다 먼저 부른다', () => {
    expect(keyDown('Enter', true).defaultPrevented).toBe(true);
    expect(onKeyDown).toHaveReturnedWith(false);
  });

  it.each([
    ['처음 누른 Enter', 'Enter', false],
    ['되풀이된 글자', 'a', true],
    ['되풀이된 지우기', 'Backspace', true],
  ])('%s는 막지 않는다', (_name, key, repeat) => {
    expect(keyDown(key, repeat).defaultPrevented).toBe(false);
  });
});
