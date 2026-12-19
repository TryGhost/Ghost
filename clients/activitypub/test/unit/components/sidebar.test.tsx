import React from 'react';
import Sidebar from '../../../src/components/layout/sidebar/sidebar';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  pathname: '/reader',
}));

vi.mock('@tryghost/admin-x-framework', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tryghost/admin-x-framework')>()),
  useLocation: () => ({ pathname: mocks.pathname }),
}));

vi.mock('@tryghost/admin-x-framework/api/current-user', () => ({
  useCurrentUser: () => ({ data: { slug: 'index' } }),
}));

vi.mock('@src/hooks/use-activity-pub-queries', () => ({
  useNotificationsCountForUser: () => ({ data: 0 }),
  useResetNotificationsCountForUser: () => ({ mutate: vi.fn() }),
  useTopicsForUser: () => ({ topicsQuery: { data: { topics: [] }, isLoading: false } }),
}));

vi.mock('@src/lib/feature-flags', () => ({
  useFeatureFlags: () => ({ isEnabled: () => false, flags: {}, allFlags: [] }),
}));

vi.mock('@tryghost/shade/app', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tryghost/shade/app')>()),
  useShade: () => ({ admin7Design: false }),
}));

vi.mock('@src/hooks/use-app-base-path', () => ({
  useAppBasePath: () => '',
}));

vi.mock('../../../src/components/layout/sidebar/sidebar-menu-link', () => ({
  default: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock('../../../src/components/layout/sidebar/feedback-box', () => ({ default: () => null }));
vi.mock('../../../src/components/layout/sidebar/recommendations', () => ({ default: () => null }));
vi.mock('@src/components/modals/new-note-modal', () => ({ default: () => null }));
vi.mock('@src/components/modals/search', () => ({ default: () => null }));
vi.mock('../../../src/components/layout/header/search-input', () => ({ default: () => null }));

afterEach(cleanup);
beforeEach(() => {
  mocks.pathname = '/reader';
});

describe('Sidebar', () => {
  it('closes the mobile sidebar after navigating to another page', () => {
    const onCloseMobileSidebar = vi.fn();
    const { rerender } = render(
      <Sidebar isMobileSidebarOpen onCloseMobileSidebar={onCloseMobileSidebar} />,
    );
    expect(onCloseMobileSidebar).not.toHaveBeenCalled();

    mocks.pathname = '/notes';
    rerender(<Sidebar isMobileSidebarOpen onCloseMobileSidebar={onCloseMobileSidebar} />);

    expect(onCloseMobileSidebar).toHaveBeenCalledTimes(1);
  });

  it('does not close the mobile sidebar when re-rendered on the same page', () => {
    const onCloseMobileSidebar = vi.fn();
    const { rerender } = render(
      <Sidebar isMobileSidebarOpen onCloseMobileSidebar={onCloseMobileSidebar} />,
    );
    rerender(<Sidebar isMobileSidebarOpen onCloseMobileSidebar={() => onCloseMobileSidebar()} />);

    expect(onCloseMobileSidebar).not.toHaveBeenCalled();
  });
});
