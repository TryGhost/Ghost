// Common test setup util - Ref: https://testing-library.com/docs/react-testing-library/setup#custom-render
import { render, within as bindQueries } from '@testing-library/react';
import type { RenderOptions } from '@testing-library/react';
import type { ContextType, ReactElement, ReactNode } from 'react';
import { t } from '../../src/utils/i18n';
import AppContext from '../../src/app-context';
import { testSite, member } from '../../src/utils/fixtures';

export type ContextOverrides = {
  [key: string]: unknown;
  site?: object;
  member?: (Partial<typeof member.free> & { metafields?: object }) | null;
  offers?: unknown[];
};

type TestContext = ContextType<typeof AppContext>;

const setupProvider = (context: TestContext) => {
  const Provider = ({ children }: { children?: ReactNode }) => {
    return <AppContext.Provider value={context}>{children}</AppContext.Provider>;
  };
  Provider.displayName = 'AppContextProvider';
  return Provider;
};

const customRender = (
  ui: ReactElement,
  {
    options = {},
    overrideContext = {},
  }: { options?: RenderOptions; overrideContext?: ContextOverrides } = {},
) => {
  const mockDoActionFn = vi.fn().mockResolvedValue(undefined);

  const context = {
    offers: Array<unknown>(),
    actionErrorMessage: null,
    lastPage: '',
    pageData: {},
    dir: 'ltr',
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

// Testing Library accepts iframe documents at runtime, but its types require an element.
export function within(container: HTMLElement | Document) {
  return bindQueries(container instanceof Document ? container.documentElement : container);
}
