import ShadeApp from '../../../../src/shade-app';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TabsTriggerCount,
} from '../../../../src/components/ui/tabs';
import { render } from '../../utils/test-utils';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('Tabs Component', () => {
  it('preserves void elements while reserving underline label width', () => {
    render(
      <Tabs defaultValue="first" variant="underline">
        <TabsList>
          <TabsTrigger value="first">
            <img alt="" src="/avatar.png" />
            First
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    const tab = screen.getByRole('tab', { name: 'First' });
    expect(tab.querySelectorAll('img')).toHaveLength(1);
  });

  it('keeps sizing copies out of tab names and renders count badges once', () => {
    render(
      <Tabs defaultValue="first" variant="underline">
        <TabsList>
          <TabsTrigger value="first">
            <>
              <span>First</span>
            </>
            <TabsTriggerCount>12</TabsTriggerCount>
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    expect(screen.getByRole('tab', { name: /^First\s*12$/ })).toBeTruthy();
    expect(screen.getAllByText('12')).toHaveLength(1);
  });

  it('preserves the slotted element when reserving underline label width', () => {
    render(
      <Tabs defaultValue="first" variant="underline">
        <TabsList>
          <TabsTrigger value="first" asChild>
            <a href="#first">First</a>
          </TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    const tab = screen.getByRole('tab', { name: 'First' });
    expect(tab.tagName).toBe('A');
    expect(tab.getAttribute('href')).toBe('#first');
  });

  it('gives tab counts a distinct semantic background', () => {
    render(
      <Tabs defaultValue="first" variant="underline">
        <TabsList>
          <TabsTrigger value="first">
            First<TabsTriggerCount>12</TabsTriggerCount>
          </TabsTrigger>
          <TabsTrigger value="second">Second</TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    const count = screen.getByText('12');

    expect(count.className).toMatch(/bg-secondary/);
    expect(count.className).toMatch(/text-xs/);
    expect(count.className).not.toMatch(/bg-surface-elevated/);
    expect(count.className).not.toMatch(/text-sm/);
  });

  it('commits a focused field before changing tabs and changes value once', () => {
    const handleBlur = vi.fn();
    const handleValueChange = vi.fn();

    const TestTabs = () => {
      const [value, setValue] = useState('first');

      return (
        <Tabs
          value={value}
          onValueChange={(nextValue) => {
            handleValueChange(nextValue);
            setValue(nextValue);
          }}
        >
          <TabsList>
            <TabsTrigger value="first">First</TabsTrigger>
            <TabsTrigger value="second">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="first">
            <input aria-label="Field" onBlur={handleBlur} />
          </TabsContent>
          <TabsContent value="second">Second panel</TabsContent>
        </Tabs>
      );
    };

    render(<TestTabs />);
    const input = screen.getByRole('textbox', { name: 'Field' });
    const secondTab = screen.getByRole('tab', { name: 'Second' });
    act(() => input.focus());

    fireEvent.mouseDown(secondTab);
    act(() => secondTab.focus());

    expect(handleBlur.mock.calls.length, 'Blur handler should run before the panel unmounts').toBe(
      1,
    );
    expect(handleValueChange.mock.calls.length, 'Value change handler should run once').toBe(1);
    expect(secondTab.getAttribute('aria-selected')).toBe('true');
  });
});

it('updates overflow fades on scroll and resize independently of the mobile flag', () => {
  let resize = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  try {
    const content = (enabled: boolean) => (
      <ShadeApp admin7Mobile={enabled} darkMode={false}>
        <Tabs defaultValue="first" variant="underline">
          <TabsList>
            <TabsTrigger value="first">First</TabsTrigger>
            <TabsTrigger value="last">Last</TabsTrigger>
          </TabsList>
        </Tabs>
      </ShadeApp>
    );
    const { rerender, unmount } = render(content(true));
    const list = screen.getByRole('tablist');
    Object.defineProperties(list, {
      clientWidth: { configurable: true, value: 300 },
      scrollWidth: { configurable: true, value: 500 },
    });
    act(() => resize());
    expect(list.style.getPropertyValue('--tabs-overflow-mask')).toContain(
      'calc(100% - 24px), transparent',
    );
    list.scrollLeft = 100;
    fireEvent.scroll(list);
    expect(list.style.getPropertyValue('--tabs-overflow-mask')).toContain(
      'transparent, black 24px',
    );
    expect(list.style.getPropertyValue('--tabs-overflow-mask')).toContain(
      'calc(100% - 24px), transparent',
    );
    list.scrollLeft = 200;
    fireEvent.scroll(list);
    expect(list.style.getPropertyValue('--tabs-overflow-mask')).not.toContain('calc(100% - 24px)');
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 500 });
    list.scrollLeft = 0;
    act(() => resize());
    expect(list.style.getPropertyValue('--tabs-overflow-mask')).toBe('');
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 });
    act(() => resize());
    rerender(content(false));
    const disabledList = screen.getByRole('tablist');
    expect(disabledList.style.getPropertyValue('--tabs-overflow-mask')).toContain(
      'calc(100% - 24px), transparent',
    );
    expect(disabledList.className).toContain('max-lg:[mask-image:var(--tabs-overflow-mask)]');
    unmount();
    expect(disconnect).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
