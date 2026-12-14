// Common test setup util - Ref: https://testing-library.com/docs/react-testing-library/setup#custom-render
import { render } from '@testing-library/react';
import type { RenderOptions } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import i18n from '@tryghost/i18n/registry/portal';
import AppContext from '../../src/app-context';
import type { PortalContext } from '../../src/app-context';
import type { Member } from '../../src/types/member';
import type { Site } from '../../src/types/site';
import { testSite, member } from '../../src/utils/fixtures';

export type ContextOverrides = Record<string, unknown> &
  Partial<Omit<PortalContext, 'site' | 'member'>> & {
    site?: Site;
    member?: Partial<Member> | null;
  };

type TestContext = Omit<
  ContextOverrides,
  'site' | 'member' | 'action' | 'brandColor' | 'doAction'
> & {
  site: Site;
  member: Partial<Member> | null;
  action: string;
  brandColor: string;
  doAction: PortalContext['doAction'];
};

type RenderWithContextOptions = {
  options?: RenderOptions;
  overrideContext?: ContextOverrides;
};

const setupProvider = (context: TestContext) => {
  const Provider = ({ children }: { children: ReactNode }) => {
    return <AppContext.Provider value={context}>{children}</AppContext.Provider>;
  };
  Provider.displayName = 'AppContextProvider';
  return Provider;
};

const customRender = (
  ui: ReactElement,
  { options = {}, overrideContext = {} }: RenderWithContextOptions = {},
) => {
  const mockDoActionFn = vi.fn().mockResolvedValue(undefined);

  // Hardcode the locale to 'en' for testing
  const { t } = i18n('en');

  const context: TestContext = {
    site: testSite,
    member: member.free,
    customFields: null,
    action: 'init:success',
    brandColor: testSite.accent_color,
    page: 'signup',
    doAction: mockDoActionFn,
    t,
    ...overrideContext,
  };
  const utils = render(ui, { wrapper: setupProvider(context), ...options });
  return {
    ...utils,
    context,
    mockDoActionFn,
  };
};

export const appRender = (ui: ReactElement, { options = {} }: { options?: RenderOptions } = {}) => {
  const mockDoActionFn = vi.fn();

  const utils = render(ui, options);
  return {
    ...utils,
    mockDoActionFn,
  };
};

// re-export everything
export * from '@testing-library/react';

// override render method
export { customRender as render };
