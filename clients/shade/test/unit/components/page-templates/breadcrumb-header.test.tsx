import { DetailPage } from '@/components/page-templates/detail-page';
import { PageChromeProvider } from '@/components/page-templates/large-page-title';
import { ListPage } from '@/components/page-templates/list-page';
import { PageHeader } from '@/components/patterns/page-header';
import { act, render, screen } from '../../utils/test-utils';

// jsdom has no layout. Move the observed marker relative to the viewport.
function mockScroll() {
  let marker: Element;
  let notify: () => void;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe(target: Element) {
        marker = target;
      }
      disconnect() {}
    },
  );
  return (distance: number) => {
    vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -distance));
    act(notify);
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { name: 'ListPage', Page: ListPage },
  { name: 'DetailPage', Page: DetailPage },
])('keeps one focused action as the $name breadcrumb header collapses and expands', ({ Page }) => {
  const scroll = mockScroll();
  render(
    <PageChromeProvider value={{ largeTitles: true }}>
      <Page>
        <Page.Header data-testid="header">
          <PageHeader blurredBackground={false} sticky={false} hideTitleOnScroll>
            <PageHeader.Left>
              <PageHeader.Breadcrumb>Members › Jamie</PageHeader.Breadcrumb>
              <PageHeader.ExpandedTitle>
                <h1>Jamie</h1>
              </PageHeader.ExpandedTitle>
            </PageHeader.Left>
            <PageHeader.Actions>
              <button type="button">Save</button>
            </PageHeader.Actions>
          </PageHeader>
        </Page.Header>
      </Page>
    </PageChromeProvider>,
  );

  const header = screen.getByTestId('header');
  const action = screen.getByRole('button');
  expect(header.hasAttribute('data-breadcrumb-header')).toBe(true);
  action.focus();
  scroll(11);
  expect(header.hasAttribute('data-condensed')).toBe(false);
  scroll(12);
  expect(header.hasAttribute('data-condensed')).toBe(true);
  expect(header.contains(screen.getByText('Members › Jamie'))).toBe(true);
  expect(screen.getByRole('button', { hidden: true })).toBe(action);
  expect(document.activeElement).toBe(action);
  scroll(0);
  expect(header.hasAttribute('data-condensed')).toBe(false);
  expect(document.activeElement).toBe(action);
});

it.each([
  { hideTitleOnScroll: undefined, breadcrumb: true },
  { hideTitleOnScroll: true, breadcrumb: false },
])(
  'keeps the title without both an opt-in and a breadcrumb ($hideTitleOnScroll, $breadcrumb)',
  ({ hideTitleOnScroll, breadcrumb }) => {
    render(
      <DetailPage.Header data-testid="header">
        <PageHeader hideTitleOnScroll={hideTitleOnScroll}>
          <PageHeader.Left>
            {breadcrumb && <PageHeader.Breadcrumb>Members › Jamie</PageHeader.Breadcrumb>}
            <PageHeader.ExpandedTitle>
              <h1>Jamie</h1>
            </PageHeader.ExpandedTitle>
          </PageHeader.Left>
        </PageHeader>
      </DetailPage.Header>,
    );

    expect(screen.getByTestId('header').hasAttribute('data-breadcrumb-header')).toBe(false);
  },
);
