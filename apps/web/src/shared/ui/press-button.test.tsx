// @vitest-environment jsdom
import { ToggleGroup } from '@ark-ui/react/toggle-group';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { getDictionary, I18nProvider } from '@/shared/i18n';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Row } from '@/shared/ui/row';

vi.hoisted(() => vi.useFakeTimers());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.useRealTimers();
});

const withI18n = (ui: ReactElement) => (
  <I18nProvider value={{ locale: 'ko', dictionary: getDictionary('ko') }}>{ui}</I18nProvider>
);

const renderButton = (ui: ReactElement) => {
  render(withI18n(ui));
  return screen.getByRole('button');
};

type ListenerArgs = Parameters<EventTarget['addEventListener']>;

function recordListeners() {
  const added: { type: string; listener: unknown; signal: AbortSignal | undefined }[] = [];
  for (const target of [window, HTMLButtonElement.prototype]) {
    const { addEventListener, removeEventListener } = target;
    vi.spyOn(target, 'addEventListener').mockImplementation(function (this: EventTarget, ...args: ListenerArgs) {
      const [type, listener, options] = args;
      added.push({ type, listener, signal: typeof options === 'object' ? options.signal : undefined });
      return Reflect.apply(addEventListener, this, args);
    });
    vi.spyOn(target, 'removeEventListener').mockImplementation(function (this: EventTarget, ...args: ListenerArgs) {
      const [type, listener] = args;
      const index = added.findIndex((entry) => entry.type === type && entry.listener === listener);
      if (index >= 0) added.splice(index, 1);
      return Reflect.apply(removeEventListener, this, args);
    });
  }
  return () => added.filter(({ signal }) => !signal?.aborted).map(({ type }) => type);
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const settled = () => pass(600);

const press = async (button: HTMLElement) => {
  fireEvent.pointerDown(button, { isPrimary: true, button: 0 });
  await settled();
};
const release = async (button: HTMLElement) => {
  fireEvent.pointerUp(button, { isPrimary: true, button: 0 });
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
    await press(button);
    expect(Number(button.style.getPropertyValue('--press-dim'))).toBeCloseTo(1);
    expect(button.style.transform).toBe('');
    await release(button);
    expect(Number(button.style.getPropertyValue('--press-dim'))).toBeCloseTo(0);
  });

  it('안의 글자를 눌러도 단추가 어두워진다', async () => {
    const button = renderButton(
      <Card interactive>
        <span>업무</span>
      </Card>,
    );
    await press(screen.getByText('업무'));
    expect(Number(button.style.getPropertyValue('--press-dim'))).toBeCloseTo(1);
  });

  it('앞에서부터 누르고 있던 Enter로는 어두워지지 않는다 (T383)', async () => {
    const button = renderButton(<Card interactive>업무</Card>);
    fireEvent.keyDown(button, { key: 'Enter', repeat: true });
    await settled();
    expect(button.style.getPropertyValue('--press-dim')).toBe('');
  });

  it('누를 때도 뗄 때도 한 번에 바뀌지 않고, 0.16초 안에 거의 다 간다', async () => {
    const button = renderButton(<Card interactive>업무</Card>);
    const dim = () => Number(button.style.getPropertyValue('--press-dim'));
    const expectHalfway = () => {
      expect(dim()).toBeGreaterThan(0.2);
      expect(dim()).toBeLessThan(0.8);
    };
    fireEvent.pointerDown(button, { isPrimary: true });
    await pass(48);
    expectHalfway();
    await pass(112);
    expect(dim()).toBeGreaterThan(0.95);
    await settled();
    fireEvent.pointerUp(button, { isPrimary: true });
    await pass(48);
    expectHalfway();
    await pass(112);
    expect(dim()).toBeLessThan(0.05);
  });

  const isShrunk = (button: HTMLElement) => button.style.transform === 'scale(0.97)';

  const pressEnter = async (button: HTMLElement) => {
    act(() => button.focus());
    fireEvent.keyDown(button, { key: 'Enter' });
    await settled();
  };

  it.each([
    { name: '손가락이 끊기면', end: () => fireEvent.pointerCancel(window, { isPrimary: true }) },
    { name: '단추 밖에서 떼면', end: () => fireEvent.pointerUp(document.body, { isPrimary: true }) },
  ])('$name 돌아온다', async ({ end }) => {
    const button = renderButton(<Button>저장</Button>);
    await press(button);
    end();
    await settled();
    expect(isShrunk(button)).toBe(false);
  });

  it('안에 든 것이 뗌을 퍼뜨리지 않아도 돌아온다', async () => {
    const button = renderButton(
      <Button>
        <span data-testid="icon" ref={(icon) => icon?.addEventListener('pointerup', (event) => event.stopPropagation())} />
      </Button>,
    );
    await press(button);
    fireEvent.pointerUp(screen.getByTestId('icon'), { isPrimary: true });
    await settled();
    expect(isShrunk(button)).toBe(false);
  });

  it.each([
    { name: 'Enter를 떼면', end: (button: HTMLElement) => fireEvent.keyUp(button, { key: 'Enter' }) },
    { name: '포커스를 잃으면', end: (button: HTMLElement) => act(() => button.blur()) },
  ])('Enter로도 줄어들고, $name 돌아온다', async ({ end }) => {
    const button = renderButton(<Button>저장</Button>);
    await pressEnter(button);
    fireEvent.keyUp(button, { key: 'Shift' });
    await settled();
    expect(isShrunk(button)).toBe(true);
    end(button);
    await settled();
    expect(isShrunk(button)).toBe(false);
  });

  it('손가락으로 누르는 동안에는 포커스를 잃거나 Enter를 떼도 그대로 누르고 있다', async () => {
    const button = renderButton(<Button>저장</Button>);
    act(() => button.focus());
    await press(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyUp(button, { key: 'Enter' });
    act(() => button.blur());
    await settled();
    expect(isShrunk(button)).toBe(true);
    await release(button);
    expect(isShrunk(button)).toBe(false);
  });

  it('Enter를 누른 채 로딩이 시작되면 돌아오고, 로딩이 끝나면 다시 줄어든다', async () => {
    const { rerender } = render(withI18n(<Button>저장</Button>));
    const button = screen.getByRole('button');
    await pressEnter(button);
    expect(isShrunk(button)).toBe(true);
    rerender(withI18n(<Button loading>저장</Button>));
    await settled();
    expect(isShrunk(button)).toBe(false);
    rerender(withI18n(<Button>저장</Button>));
    await settled();
    expect(isShrunk(button)).toBe(true);
  });

  it('누른 채 disabled가 되고 blur가 오지 않아도, Enter를 떼면 돌아온다', async () => {
    const { rerender } = render(withI18n(<Button>저장</Button>));
    const button = screen.getByRole('button');
    fireEvent.keyDown(button, { key: 'Enter' });
    await settled();
    expect(isShrunk(button)).toBe(true);
    rerender(withI18n(<Button disabled>저장</Button>));
    fireEvent.keyUp(document.body, { key: 'Enter' });
    await settled();
    expect(isShrunk(button)).toBe(false);
  });

  it.each([
    { name: '오른쪽 단추', start: { pointerType: 'mouse', button: 2, isPrimary: true } },
    { name: '두 번째 손가락', start: { pointerType: 'touch', button: 0, isPrimary: false } },
  ])('$name: 누름이 아니고, 떼도 누름을 끝내지 않는다', async ({ start }) => {
    const button = renderButton(<Button>저장</Button>);
    fireEvent.pointerDown(button, start);
    await settled();
    expect(isShrunk(button)).toBe(false);
    await press(button);
    fireEvent.pointerUp(button, start);
    await settled();
    expect(isShrunk(button)).toBe(true);
    await release(button);
    expect(isShrunk(button)).toBe(false);
  });

  it('Enter가 아닌 키와 disabled 단추는 줄어들지 않는다', async () => {
    const button = renderButton(<Button>저장</Button>);
    act(() => button.focus());
    fireEvent.keyDown(button, { key: ' ' });
    await settled();
    expect(isShrunk(button)).toBe(false);
    cleanup();
    const disabled = renderButton(<Button disabled>저장</Button>);
    await press(disabled);
    expect(isShrunk(disabled)).toBe(false);
  });

  it('효과가 있는 단추는 tabindex를 갖고, 부르는 쪽이 준 값이 이긴다', () => {
    expect(renderButton(<Card interactive>업무</Card>).getAttribute('tabindex')).toBe('0');
    cleanup();
    expect(renderButton(<Button tabIndex={-1}>저장</Button>).getAttribute('tabindex')).toBe('-1');
    cleanup();
    expect(renderButton(<Button loading>저장</Button>).getAttribute('tabindex')).toBe(null);
  });

  it('떼고 나서 다시 누르면 다시 줄어든다', async () => {
    const button = renderButton(<Button>저장</Button>);
    await press(button);
    await release(button);
    await press(button);
    expect(isShrunk(button)).toBe(true);
  });

  it('Ark의 묶음 안에서는 화살표로 옮기고, 부르는 쪽의 누름 처리도 부른다', async () => {
    const onPointerDown = vi.fn();
    render(
      withI18n(
        <ToggleGroup.Root>
          <ToggleGroup.Item value="30" asChild>
            <Button onPointerDown={onPointerDown}>30분</Button>
          </ToggleGroup.Item>
          <ToggleGroup.Item value="60" asChild>
            <Button>60분</Button>
          </ToggleGroup.Item>
        </ToggleGroup.Root>,
      ),
    );
    const first = screen.getByText('30분');
    fireEvent.pointerDown(first, { isPrimary: true });
    expect(onPointerDown).toHaveBeenCalledOnce();
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    await settled();
    expect(document.activeElement).toBe(screen.getByText('60분'));
  });

  it('단추는 누르는 동안에만 이벤트를 듣는다: 목록이 길어도 줄마다 치울 것이 없다 (T381)', () => {
    const listening = recordListeners();
    const button = renderButton(<Card interactive>업무</Card>);
    act(() => button.focus());
    expect(listening()).toEqual([]);
    fireEvent.pointerDown(button, { isPrimary: true });
    expect(listening()).toEqual(['pointerup', 'pointercancel']);
    fireEvent.pointerUp(button, { isPrimary: true });
    expect(listening()).toEqual([]);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.keyDown(button, { key: 'Enter', repeat: true });
    expect(listening()).toEqual(['pointerup', 'pointercancel', 'keyup', 'blur']);
    cleanup();
    expect(listening()).toEqual([]);
  });
});
