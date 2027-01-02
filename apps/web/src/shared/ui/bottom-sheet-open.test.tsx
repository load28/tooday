// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BottomSheet } from '@/shared/ui/bottom-sheet';
import { closeTopSheet, isAnySheetOpen } from '@/shared/ui/open-sheets';

afterEach(() => {
  cleanup();
});

describe('바텀 시트와 열린 시트 목록 (T476)', () => {
  it('열려 있는 동안만 목록에 있고, 닫게 하면 마지막으로 받은 onClose를 부른다', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender, unmount } = render(<BottomSheet open={false} onClose={first} ariaLabel="시트" />);
    expect(isAnySheetOpen()).toBe(false);

    rerender(<BottomSheet open onClose={first} ariaLabel="시트" />);
    expect(isAnySheetOpen()).toBe(true);
    rerender(<BottomSheet open onClose={latest} ariaLabel="시트" />);
    expect(closeTopSheet()).toBe(true);
    expect(latest).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();

    rerender(<BottomSheet open={false} onClose={latest} ariaLabel="시트" />);
    expect(isAnySheetOpen()).toBe(false);

    rerender(<BottomSheet open onClose={latest} ariaLabel="시트" />);
    unmount();
    expect(isAnySheetOpen()).toBe(false);
  });
});
