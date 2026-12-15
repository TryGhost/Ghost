import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import {
  Sidebar,
  SidebarContent,
  SidebarProvider,
  SidebarTrigger,
} from '../../../../src/components/ui/sidebar';
import { render } from '../../utils/test-utils';

const SAFE_AREA_SIDES = ['top', 'right', 'bottom', 'left'];

function renderSidebar(providerProps: React.ComponentProps<typeof SidebarProvider> = {}) {
  return render(
    <SidebarProvider {...providerProps}>
      <Sidebar>
        <SidebarContent />
      </Sidebar>
      <SidebarTrigger data-testid="sidebar-trigger" />
    </SidebarProvider>,
  );
}

describe('Sidebar', () => {
  beforeAll(() => {
    // jsdom does not implement matchMedia, which useIsMobile relies on
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  });

  afterEach(() => {
    for (const side of SAFE_AREA_SIDES) {
      document.documentElement.style.removeProperty(`--ghost-safe-area-inset-${side}`);
    }
    vi.restoreAllMocks();
  });

  it('SidebarTrigger toggles aria-expanded with the sidebar state', () => {
    renderSidebar({ defaultOpen: true });

    const trigger = screen.getByTestId('sidebar-trigger');
    expect(trigger.getAttribute('aria-expanded'), 'trigger should be expanded initially').toBe(
      'true',
    );

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded'), 'trigger should collapse on click').toBe('false');

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded'), 'trigger should expand again on click').toBe(
      'true',
    );
  });

  it('SidebarTrigger reflects a controlled collapsed state', () => {
    renderSidebar({ open: false });

    const trigger = screen.getByTestId('sidebar-trigger');
    expect(
      trigger.getAttribute('aria-expanded'),
      'trigger should reflect the controlled state',
    ).toBe('false');
  });

  it('SidebarTrigger aria-controls references the sidebar element', () => {
    renderSidebar();

    const trigger = screen.getByTestId('sidebar-trigger');
    const sidebar = screen.getByRole('navigation');

    expect(sidebar.id, 'sidebar should have an id').toBeTruthy();
    expect(trigger.getAttribute('aria-controls'), 'aria-controls should match the sidebar id').toBe(
      sidebar.id,
    );
  });

  it('renders outside an app', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderSidebar();

    expect(screen.getByRole('navigation')).toBeTruthy();
    expect(error).not.toHaveBeenCalled();
  });

  it('renders nothing in an app, from when the app SDK sets the safe area, and reports it once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderSidebar();

    await act(async () => {
      for (const side of SAFE_AREA_SIDES) {
        document.documentElement.style.setProperty(`--ghost-safe-area-inset-${side}`, '0px');
      }
    });
    fireEvent.click(screen.getByTestId('sidebar-trigger'));

    expect(screen.queryByRole('navigation')).toBeNull();
    const reports = error.mock.calls.filter(([message]) => String(message).startsWith('Shade:'));
    expect(reports.length).toBe(1);
  });
});
