import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '@tryghost/admin-x-framework/api/users';
import { settingsCommentsEnabledToggle } from '@tryghost/test-data/selectors/editor';
import type { PostCardConfig, PostType } from '@/editor/card-config';
import type { EditorSessionHandle } from '@/editor/session/use-editor-session';
import { PostSettingsSidebar } from './post-settings-sidebar';

const mocks = vi.hoisted(() => ({
  port: {
    settings: {
      featured: false,
      comments_enabled: true,
    },
    supportsCommentsEnabled: true,
    editSettings: vi.fn(),
  },
  urlSection: vi.fn(() => null),
}));

vi.mock('./editor-settings-port', () => ({
  isNewPost: () => false,
  useEditorSettingsPort: () => mocks.port,
}));

vi.mock('./access-section', () => ({ AccessSection: () => null }));
vi.mock('./authors-section', () => ({ AuthorsSection: () => null }));
vi.mock('./code-injection-section', () => ({ CodeInjectionSection: () => null }));
vi.mock('./delete-section', () => ({ DeleteSection: () => null }));
vi.mock('./keyboard-shortcuts-section', () => ({ KeyboardShortcutsSection: () => null }));
vi.mock('./meta-data-tabs-section', () => ({ MetaDataTabsSection: () => null }));
vi.mock('./post-history-section', () => ({ PostHistorySection: () => null }));
vi.mock('./publish-date-section', () => ({ PublishDateSection: () => null }));
vi.mock('./show-title-section', () => ({ ShowTitleSection: () => null }));
vi.mock('./tags-section', () => ({ TagsSection: () => null }));
vi.mock('./template-section', () => ({ TemplateSection: () => null }));
vi.mock('./url-section', () => ({ UrlSection: mocks.urlSection }));

const CARD_CONFIG = {} as PostCardConfig;
const ADMIN_USER = {
  roles: [{ name: 'Administrator' }],
} as unknown as User;
const CONTRIBUTOR_USER = {
  roles: [{ name: 'Contributor' }],
} as unknown as User;

function handle(kind: 'idle' | 'debouncing') {
  return { state: { kind } } as EditorSessionHandle;
}

function Sidebar({
  session,
  siteUrl,
  postType = 'post',
  currentUser = ADMIN_USER,
}: {
  session: EditorSessionHandle;
  siteUrl: string;
  postType?: PostType;
  currentUser?: User;
}) {
  return (
    <PostSettingsSidebar
      cardConfig={CARD_CONFIG}
      currentUser={currentUser}
      featureImage={null}
      hasInlineExcerpt={true}
      postType={postType}
      session={session}
      siteUrl={siteUrl}
    />
  );
}

describe('PostSettingsSidebar renders', () => {
  beforeEach(() => {
    mocks.port.settings.comments_enabled = true;
    mocks.port.supportsCommentsEnabled = true;
    mocks.port.editSettings.mockClear();
  });

  it('does not rebuild an unaffected section when only save state changes', () => {
    const { rerender } = render(<Sidebar session={handle('idle')} siteUrl="https://example.com" />);

    expect(mocks.urlSection).toHaveBeenCalledTimes(1);

    rerender(<Sidebar session={handle('debouncing')} siteUrl="https://example.com" />);

    expect(mocks.urlSection).toHaveBeenCalledTimes(1);

    // A prop the URL section reads still moves it, so the probe catches renders.
    rerender(<Sidebar session={handle('debouncing')} siteUrl="https://example.org" />);

    expect(mocks.urlSection).toHaveBeenCalledTimes(2);
  });

  it('renders Enable comments toggle for posts when user can manage post', () => {
    mocks.port.settings.comments_enabled = true;
    render(
      <Sidebar
        currentUser={ADMIN_USER}
        postType="post"
        session={handle('idle')}
        siteUrl="https://example.com"
      />,
    );

    const toggle = screen.getByTestId(settingsCommentsEnabledToggle);
    expect(toggle).toBeInTheDocument();
    expect(screen.getByLabelText('Enable comments')).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(mocks.port.editSettings).toHaveBeenCalledWith({ comments_enabled: false });
  });

  it('hides Enable comments toggle for pages', () => {
    render(
      <Sidebar
        currentUser={ADMIN_USER}
        postType="page"
        session={handle('idle')}
        siteUrl="https://example.com"
      />,
    );

    expect(screen.queryByTestId(settingsCommentsEnabledToggle)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Enable comments')).not.toBeInTheDocument();
  });

  it('hides Enable comments toggle for contributors', () => {
    render(
      <Sidebar
        currentUser={CONTRIBUTOR_USER}
        postType="post"
        session={handle('idle')}
        siteUrl="https://example.com"
      />,
    );

    expect(screen.queryByTestId(settingsCommentsEnabledToggle)).not.toBeInTheDocument();
  });

  it('hides Enable comments toggle when backend does not support comments_enabled', () => {
    mocks.port.supportsCommentsEnabled = false;
    mocks.port.settings.comments_enabled = true;

    render(
      <Sidebar
        currentUser={ADMIN_USER}
        postType="post"
        session={handle('idle')}
        siteUrl="https://example.com"
      />,
    );

    expect(screen.queryByTestId(settingsCommentsEnabledToggle)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Enable comments')).not.toBeInTheDocument();
    expect(mocks.port.settings.comments_enabled).toBe(true);
  });
});
